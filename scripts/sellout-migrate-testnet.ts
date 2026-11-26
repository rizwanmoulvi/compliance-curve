/**
 * BSC Testnet: prove the full lifecycle on the real OpenFour Core, including migration.
 *
 * Creates a small Compliance Curve launch (1,000 of 1,250 tokens for sale, the curve's 80% ratio, 0.002 BNB raise, 600 per wallet),
 * has two verified investors buy it out, then checks what the launch's migrate module did:
 * - settlement module (current preset): the buy that sells out settles it. Core emits MigrateExecuted,
 *   the vault's raise goes to the creator, and the phase becomes Migrated.
 * - locked module (launches created before the fix): Core.migrate is sent as a real transaction and is a
 *   silent no-op on the real Core (no MigrateExecuted, vault unchanged), i.e. the raise is stranded.
 * Results go to deployments/bsc-testnet.json under PROBE_KEY (default `selloutProbe`); the demo token is untouched.
 * PROBE_TOKEN=<address> reruns only the post-sell-out checks against an existing probe.
 * NAME, SYMBOL and RAISE (BNB) override the launch.
 *
 *   set -a; source .env; source .env.investors; set +a
 *   npx hardhat run scripts/sellout-migrate-testnet.ts --network bsctestnet
 */
import { ethers } from "hardhat";
import { Interface, Wallet, parseEther, formatEther } from "ethers";
import { encodeCreateArgs, signCreate, TransferPolicy } from "./lib/encoding";
import { CORE_ABI, connectFork, overrides, readDeployment, writeDeployment } from "./lib/testnet";

const TOOLS_ABI = [
  "function estimateBuy(address token,address trader,uint256 amount,uint256 options,bytes proof) returns (tuple(uint256 curveQuote, uint256 totalFee, uint256 userPays, uint256 userReceives, uint256 tokenAmount, uint256 executionPrice))",
];
const CORE_EXTRA = [
  "function buy(address token, uint256 amount, uint256 maxQuotePayAmount, uint256 options, bytes proof) payable",
  "function sell(address token, uint256 amount, uint256 minQuoteRecvAmount, uint256 options, bytes proof)",
  "function migrate(address token)",
];
const VAULT_ABI = ["function isSoldOut() view returns (bool)", "function phase() view returns (uint8)"];
const MIGRATE_EVENT = "event MigrateExecuted(uint256 indexed presetId, address indexed caller, address indexed token, address vault, address migrateModule, bytes8 migrateTagId, uint256 totalRaised, uint256 remainingForSale, bytes32 hookDataHash, uint8 migratedDataVersion, bytes encodedMigratedData)";
const ERC20_ABI = ["function balanceOf(address) view returns (uint256)"];

async function main() {
  const { signer, chainId, core: coreSigner, coreAddr, toolsAddr, wbnb } = await connectFork();
  const d = readDeployment();
  if (!d.presetId || !d.identity?.identityRegistry) throw new Error("Run deploy-compliance.ts and register-preset.ts first.");
  const keyA = process.env.INVESTOR_A_KEY;
  const keyC = process.env.INVESTOR_C_KEY;
  if (!keyA || !keyC) throw new Error("Set INVESTOR_A_KEY and INVESTOR_C_KEY (verified test investors).");
  const A = new Wallet(keyA, ethers.provider);
  const C = new Wallet(keyC, ethers.provider);
  const ov = overrides();

  const errs = new Interface([
    ...(await ethers.getContractFactory("ComplianceToken")).interface.fragments.filter((f) => f.type === "error"),
    ...(await ethers.getContractFactory("ComplianceTradeModule")).interface.fragments.filter((f) => f.type === "error"),
    ...(await ethers.getContractFactory("ComplianceLockedMigrateModule")).interface.fragments.filter((f) => f.type === "error"),
    ...(await ethers.getContractFactory("LocalOpenFourCore")).interface.fragments.filter((f) => f.type === "error"),
  ]);
  const reason = (e: any): string => {
    for (let c = e; c; c = c.error ?? c.info?.error ?? c.cause) {
      const data = c.data?.data ?? c.data;
      if (typeof data === "string" && data.length >= 10) {
        try {
          const p = errs.parseError(data)!;
          return `${p.name}(${p.args.map(String).join(", ")})`;
        } catch {
          return `unknown error ${data.slice(0, 10)}`;
        }
      }
    }
    return e.shortMessage ?? e.message;
  };

  const core = (w: Wallet) => new ethers.Contract(coreAddr, [...CORE_ABI, ...CORE_EXTRA], w);
  let token: string;
  let vault: any;
  let probe: Record<string, any>;
  const PROBE_KEY = process.env.PROBE_KEY || "selloutProbe";
  const save = () => writeDeployment({ [PROBE_KEY]: probe });
  const quote = new ethers.Contract(wbnb, ERC20_ABI, ethers.provider);
  let lastBuyRc: any;
  if (process.env.PROBE_TOKEN) {
    probe = d[PROBE_KEY];
    if (!probe || probe.token.toLowerCase() !== process.env.PROBE_TOKEN.toLowerCase()) throw new Error("PROBE_TOKEN does not match selloutProbe.token");
    token = probe.token;
    vault = new ethers.Contract(probe.vault, VAULT_ABI, ethers.provider);
    console.log(`reusing PROBE ${token}`);
  } else {
  // 1. Create the small launch.
  const block = await ethers.provider.getBlock("latest");
  const createArgs = encodeCreateArgs({
    requestId: BigInt(Date.now()) * 1000n,
    presetId: BigInt(d.presetId),
    validTimestamp: BigInt(block!.timestamp + 1800),
    name: process.env.NAME || "Sellout Probe",
    symbol: process.env.SYMBOL || "PROBE",
    tokenUri: "",
    maxSupply: parseEther("1250"),
    saleAmount: parseEther("1000"),
    raiseAmount: parseEther(process.env.RAISE || "0.002"),
    quoteAsset: wbnb,
    createFee: 0n,
    curveParams: "0x",
    compliance: {
      identityRegistry: d.identity.identityRegistry,
      complianceAgent: signer.address,
      requireVerification: true,
      maxBalance: parseEther("600"),
      maxHolders: 0n,
      restrictedCountries: [408],
      transferPolicy: TransferPolicy.Permissioned,
    },
  });
  const signature = await signCreate(signer, signer.address, BigInt(chainId), createArgs);
  await coreSigner.createToken.staticCall(createArgs, signature, ov);
  const createRc = await (await coreSigner.createToken(createArgs, signature, ov)).wait();
  const ev = createRc!.logs.map((l: any) => { try { return coreSigner.interface.parseLog(l); } catch { return null; } }).find((x: any) => x?.name === "TokenCreated");
  if (!ev) throw new Error("TokenCreated not found");
  token = ev.args.token;
  vault = new ethers.Contract(ev.args.vault, VAULT_ABI, ethers.provider);
  probe = { token, name: ev.args.name, symbol: ev.args.symbol, vault: ev.args.vault, migrateModule: ev.args.migrateModule, createTx: createRc!.hash, buys: [] as any[] };
  save();
  console.log(`✓ created ${ev.args.symbol} ${token} (tx ${createRc!.hash}), migrate module ${ev.args.migrateModule}`);

  // 2. Two verified investors buy the whole sale (500 each, under the 600 per-wallet cap).
  const tools = new ethers.Contract(toolsAddr, TOOLS_ABI, ethers.provider);
  for (const [label, w] of [["A", A], ["C", C]] as const) {
    const amount = parseEther("500");
    const est = await tools.estimateBuy.staticCall(token, w.address, amount, 0, "0x");
    const maxPay = (est.userPays * 110n) / 100n + 1n;
    try {
      await core(w).buy.staticCall(token, amount, maxPay, 0, "0x", { value: maxPay });
    } catch (e) {
      console.log(`✗ ${label} buy 500 would revert: ${reason(e)}; stopping before spending gas`);
      probe.stoppedAt = { step: `buy ${label}`, reason: reason(e) };
      save();
      process.exitCode = 1;
      return;
    }
    const rc = await (await core(w).buy(token, amount, maxPay, 0, "0x", { ...ov, value: maxPay, gasLimit: 1_500_000n })).wait();
    lastBuyRc = rc;
    probe.buys.push({ trader: w.address, amount: "500", tx: rc!.hash });
    console.log(`✓ ${label} bought 500 ${probe.symbol ?? "PROBE"}, paid ≈ ${formatEther(est.userPays)} BNB (tx ${rc!.hash})`);
  }
  }

  let soldOut: boolean | string = "unknown";
  try { soldOut = await vault.isSoldOut(); } catch { /* the fork vault may not expose it */ }
  let phase: string = "unknown";
  try { phase = String(await vault.phase()); } catch { /* idem */ }
  probe.soldOut = soldOut;
  probe.vaultPhase = phase;
  console.log(`  vault isSoldOut=${soldOut} phase=${phase}`);

  // 3. A sell after sell-out (dry run): curve trading should be closed.
  try {
    await core(A).sell.staticCall(token, parseEther("1"), 0, 0, "0x");
    probe.sellAfterSellout = "allowed";
    console.log("  sell after sell-out: allowed by Core");
  } catch (e) {
    probe.sellAfterSellout = `rejected: ${reason(e)}`;
    console.log(`✓ sell after sell-out rejected: ${reason(e)}`);
  }

  const migrateIface = new Interface([MIGRATE_EVENT]);
  const hasMigrateEvent = (r: any) => (r?.logs ?? []).some((l: any) => { try { return migrateIface.parseLog(l)?.name === "MigrateExecuted"; } catch { return false; } });
  const tok = new ethers.Contract(token, ERC20_ABI, ethers.provider);

  if (phase === "3") {
    // 4a. Settlement module: the buy that sold out also settled the launch.
    const settledQuote = (r: any) => {
      for (const l of r.logs ?? []) {
        try {
          const p = migrateIface.parseLog(l);
          if (p?.name === "MigrateExecuted") return formatEther(ethers.AbiCoder.defaultAbiCoder().decode(["address", "uint256", "uint256"], p.args.encodedMigratedData)[1]);
        } catch { /* not ours */ }
      }
      return "unknown";
    };
    probe.settlement = {
      tx: lastBuyRc?.hash ?? probe.settlement?.tx,
      migrateExecutedEmitted: lastBuyRc ? hasMigrateEvent(lastBuyRc) : probe.settlement?.migrateExecutedEmitted,
      creator: signer.address,
      // From MigrateExecuted: the creator's balance change can also include protocol fees when the creator is the fork's fee recipient.
      quotePaidToCreator: lastBuyRc ? settledQuote(lastBuyRc) : probe.settlement?.quotePaidToCreator,
      vaultAfter: { tokens: formatEther(await tok.balanceOf(vault.target)), quote: formatEther(await quote.balanceOf(vault.target)), phase },
      result: "settled: raise paid to creator, no pool, unsold tokens locked in vault",
    };
    console.log(`✓ settled in the sell-out buy ${probe.settlement.tx}: creator paid ${probe.settlement.quotePaidToCreator} WBNB, vault quote now ${probe.settlement.vaultAfter.quote}`);
    try {
      await core(A).migrate.staticCall(token);
      probe.migrateAgain = "allowed (unexpected)";
    } catch (e) {
      probe.migrateAgain = `rejected: ${reason(e)}`;
      console.log(`✓ second migrate rejected: ${reason(e)}`);
    }
  } else {
  // 4b. Locked module: migrate as a real transaction. Locked means: it reverts, or it emits no MigrateExecuted and moves nothing.
  const before = { tokens: await tok.balanceOf(vault.target), quote: await quote.balanceOf(vault.target), phase };
  let dryRun = "succeeded";
  try { await core(A).migrate.staticCall(token); } catch (e) { dryRun = `reverted: ${reason(e)}`; }
  const tx = await core(A).migrate(token, { ...ov, gasLimit: 400_000n });
  let rc: any;
  try { rc = await tx.wait(); } catch { rc = await ethers.provider.getTransactionReceipt(tx.hash); }
  const migrated = hasMigrateEvent(rc);
  const after = { tokens: await tok.balanceOf(vault.target), quote: await quote.balanceOf(vault.target), phase: String(await vault.phase().catch(() => "unknown")) };
  const unchanged = before.tokens === after.tokens && before.quote === after.quote && before.phase === after.phase;
  const locked = rc?.status === 0 || (!migrated && unchanged);
  probe.migrate = {
    tx: tx.hash,
    txStatus: rc?.status === 0 ? "reverted" : "succeeded",
    dryRun,
    migrateExecutedEmitted: migrated,
    vaultBefore: { tokens: formatEther(before.tokens), quote: formatEther(before.quote), phase: before.phase },
    vaultAfter: { tokens: formatEther(after.tokens), quote: formatEther(after.quote), phase: after.phase },
    result: locked ? "locked: nothing migrated" : "MIGRATED (lock failed)",
  };
  console.log(`${locked ? "✓" : "✗"} migrate tx ${tx.hash}: ${probe.migrate.txStatus}, MigrateExecuted=${migrated}, vault unchanged=${unchanged}`);
  if (!locked) process.exitCode = 1;
  }

  // 5. Tokens stay permissioned after the curve ends: transfer to an unverified wallet must fail.
  const unverified = process.env.INVESTOR_B_ADDRESS;
  if (unverified) {
    const t = await ethers.getContractAt("ComplianceToken", token, A);
    try {
      await t.transfer.staticCall(unverified, parseEther("1"));
      probe.transferToUnverifiedAfterSellout = "allowed";
      console.log("✗ transfer to unverified wallet after sell-out allowed");
      process.exitCode = 1;
    } catch (e) {
      probe.transferToUnverifiedAfterSellout = `rejected: ${reason(e)}`;
      console.log(`✓ transfer to unverified wallet after sell-out rejected: ${reason(e)}`);
    }
  }

  save();
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
