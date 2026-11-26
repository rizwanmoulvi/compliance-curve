/**
 * Export create / buy / sell / migrate records for every Compliance Curve launch on BSC Testnet
 * to records/tokens.json, read from chain logs of the real OpenFour Core (read-only, no gas).
 *
 * Shape: the OpenFour Workbench `tokens.json` ({ tokens: [{ tokenAddress, name, symbol, presetId,
 * presetName, creator, txHash, chainId, quoteAsset, createdAt }] }) plus, per token, a `records`
 * block with every TradeExecuted / MigrateExecuted event, and a top-level `fork` block.
 *
 *   npx hardhat run scripts/export-records.ts --network bsctestnet
 */
import fs from "node:fs";
import path from "node:path";
import { ethers } from "hardhat";
import { formatEther } from "ethers";
import { readDeployment } from "./lib/testnet";

const OUT = path.join(__dirname, "..", "records", "tokens.json");
const CHUNK = 4000;
const SCAN = "https://testnet.bscscan.com/tx/";

async function getLogsChunked(filter: { address: string; topics: (string | null | string[])[] }, from: number, to: number) {
  const logs = [];
  for (let start = from; start <= to; start += CHUNK) {
    const end = Math.min(start + CHUNK - 1, to);
    for (let attempt = 0; ; attempt++) {
      try {
        logs.push(...(await ethers.provider.getLogs({ ...filter, fromBlock: start, toBlock: end })));
        break;
      } catch (e) {
        if (attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
  }
  return logs;
}

async function main() {
  const d = readDeployment();
  const { chainId } = await ethers.provider.getNetwork();
  if (chainId !== 97n) throw new Error(`expected BSC Testnet (97), got ${chainId}`);
  const core = await ethers.getContractAt("IOpenFourCore", d.core);
  const iface = core.interface;
  const latest = await ethers.provider.getBlockNumber();
  const from = Number(d.startBlock);
  const presetTopic = ethers.zeroPadValue(ethers.toBeHex(BigInt(d.presetId)), 32);
  const blockTimes = new Map<number, string>();
  const when = async (n: number) => {
    if (!blockTimes.has(n)) blockTimes.set(n, new Date(Number((await ethers.provider.getBlock(n))!.timestamp) * 1000).toISOString());
    return blockTimes.get(n)!;
  };

  const created = await getLogsChunked({ address: d.core, topics: [iface.getEvent("TokenCreated")!.topicHash, presetTopic] }, from, latest);
  const trades = await getLogsChunked({ address: d.core, topics: [iface.getEvent("TradeExecuted")!.topicHash] }, from, latest);
  const migrations = await getLogsChunked({ address: d.core, topics: [iface.getEvent("MigrateExecuted")!.topicHash, presetTopic] }, from, latest);
  console.log(`blocks ${from}..${latest}: ${created.length} created, ${trades.length} trades, ${migrations.length} migrations`);

  const probes = [d.selloutProbe, d.settlementProbe].filter(Boolean);
  const tokens = [];
  for (const log of created) {
    const ev = iface.parseLog(log)!;
    const token: string = ev.args.token;
    const mine = (l: any) => iface.parseLog(l)!.args.token.toLowerCase() === token.toLowerCase();
    const tradeRows = await Promise.all(
      trades.filter(mine).map(async (l) => {
        const a = iface.parseLog(l)!.args;
        return {
          side: a.isBuy ? "buy" : "sell",
          trader: a.trader,
          tokenAmount: formatEther(a.tokenAmount),
          quoteAmount: formatEther(a.traderQuoteAmount),
          lastPrice: formatEther(a.lastPrice),
          remainingForSale: formatEther(a.remainingForSale),
          block: l.blockNumber,
          time: await when(l.blockNumber),
          txHash: l.transactionHash,
          explorer: SCAN + l.transactionHash,
        };
      }),
    );
    const migrateRows = migrations.filter(mine).map((l) => {
      const a = iface.parseLog(l)!.args;
      const [recipient, quoteAmount, unsoldTokens] = ethers.AbiCoder.defaultAbiCoder().decode(["address", "uint256", "uint256"], a.encodedMigratedData);
      return {
        type: "settlement", block: l.blockNumber, txHash: l.transactionHash, explorer: SCAN + l.transactionHash,
        totalRaised: formatEther(a.totalRaised), paidTo: recipient, quotePaid: formatEther(quoteAmount), unsoldTokensLockedInVault: formatEther(unsoldTokens),
      };
    });
    const probe = probes.find((p: any) => p.token.toLowerCase() === token.toLowerCase());
    const isProbe = Boolean(probe);
    const migrateTag = await ethers.provider
      .call({ to: ev.args.migrateModule, data: new ethers.Interface(["function descriptor() view returns (bytes8,string,string)"]).encodeFunctionData("descriptor") })
      .then((r) => new ethers.Interface(["function descriptor() view returns (bytes8,string,string)"]).decodeFunctionResult("descriptor", r)[1] as string)
      .catch(() => "unknown");
    tokens.push({
      tokenAddress: token,
      name: ev.args.name,
      symbol: ev.args.symbol,
      presetId: ev.args.presetId.toString(),
      presetName: "Compliance Curve",
      creator: ev.args.creator,
      txHash: log.transactionHash,
      chainId: Number(chainId),
      quoteAsset: ev.args.quoteAsset,
      createdAt: await when(log.blockNumber),
      records: {
        create: { block: log.blockNumber, txHash: log.transactionHash, explorer: SCAN + log.transactionHash, vault: ev.args.vault, tradeModule: ev.args.tradeModule, migrateModule: ev.args.migrateModule },
        buys: tradeRows.filter((r) => r.side === "buy"),
        sells: tradeRows.filter((r) => r.side === "sell"),
        migrate: {
          module: migrateTag,
          policy: migrateTag === "module.migrate.compliance_settlement"
            ? "settles when sold out: raise paid to the creator, no DEX pool, unsold tokens stay locked in the vault"
            : "legacy locked module: never migrates (launch created before the settlement fix)",
          migrateExecutedEvents: migrateRows,
          ...(isProbe && (probe.migrate || probe.settlement)
            ? {
                ...(probe.migrate ? { attempt: { ...probe.migrate, explorer: SCAN + probe.migrate.tx } } : {}),
                ...(probe.settlement ? { settlement: { ...probe.settlement, explorer: SCAN + probe.settlement.tx }, migrateAgain: probe.migrateAgain } : {}),
                soldOut: probe.soldOut,
                sellAfterSellout: probe.sellAfterSellout,
                transferToUnverifiedAfterSellout: probe.transferToUnverifiedAfterSellout,
              }
            : {}),
        },
      },
    });
  }
  tokens.sort((a, b) => b.records.create.block - a.records.create.block);

  const out = {
    generatedAt: new Date().toISOString(),
    note: "Records from the real OpenFour Core on BSC Testnet, read from chain logs. The `tokens` array follows the OpenFour Workbench tokens.json shape; `records` is added per token.",
    fork: { chainId: Number(chainId), registry: d.registry, core: d.core, tools: d.tools, presetId: String(d.presetId), validator: d.validator, scannedBlocks: [from, latest] },
    tokens,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
  for (const t of tokens) {
    console.log(`${t.symbol} ${t.tokenAddress}: ${t.records.buys.length} buys, ${t.records.sells.length} sells, ${t.records.migrate.migrateExecutedEvents.length} migrations${(t.records.migrate as any).attempt ? `, migrate attempt: ${(t.records.migrate as any).attempt.result}` : ""}`);
  }
  console.log("wrote", path.relative(process.cwd(), OUT));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
