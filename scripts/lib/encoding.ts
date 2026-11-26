import { AbiCoder, Signer, ZeroAddress, ZeroHash, getBytes, keccak256, solidityPacked, toUtf8Bytes } from "ethers";

/** Shared encoders for Compliance Curve create params. Field order must match the Solidity structs. */
const coder = AbiCoder.defaultAbiCoder();

export const PRESET_TAGS = {
  tokenImpl: "token.compliance",
  tokenModule: "module.token.compliance",
  trade: "module.trade.compliance",
  migrate: "module.migrate.compliance_settlement",
  // Used by launches created before the settlement module (BNB DOGE, Sellout Probe on BSC Testnet).
  migrateLocked: "module.migrate.compliance_locked",
  customData: "module.data.compliance",
  localCurve: "module.curve.linear_bonding_local",
} as const;

export const moduleKey = (source: string) => keccak256(toUtf8Bytes(source));

export const TransferPolicy = { Permissioned: 0, Locked: 1 } as const;

/** Mirrors `ComplianceToken.ComplianceConfig`. */
export interface ComplianceConfig {
  identityRegistry: string;
  complianceAgent?: string;
  requireVerification?: boolean;
  maxBalance?: bigint;
  maxHolders?: bigint;
  restrictedCountries?: number[];
  transferPolicy?: number;
}

/** Mirrors `ComplianceTradeModule.TradeConfig`. */
export interface TradeConfig {
  maxBuyPerTx?: bigint;
  maxSellPerTx?: bigint;
  maxCumulativeBuy?: bigint;
  buyFeeBps?: number;
  sellFeeBps?: number;
  feeRecipient?: string;
}

export const COMPLIANCE_CONFIG_TUPLE = "tuple(address,address,bool,uint256,uint256,uint16[],uint8)";
export const TRADE_CONFIG_TUPLE = "tuple(uint256,uint256,uint256,uint16,uint16,address)";

export function encodeComplianceConfig(c: ComplianceConfig): string {
  return coder.encode(
    [COMPLIANCE_CONFIG_TUPLE],
    [[
      c.identityRegistry,
      c.complianceAgent ?? ZeroAddress,
      c.requireVerification ?? true,
      c.maxBalance ?? 0n,
      c.maxHolders ?? 0n,
      c.restrictedCountries ?? [],
      c.transferPolicy ?? TransferPolicy.Permissioned,
    ]],
  );
}

export function encodeTradeConfig(t: TradeConfig = {}): string {
  return coder.encode(
    [TRADE_CONFIG_TUPLE],
    [[
      t.maxBuyPerTx ?? 0n,
      t.maxSellPerTx ?? 0n,
      t.maxCumulativeBuy ?? 0n,
      t.buyFeeBps ?? 0,
      t.sellFeeBps ?? 0,
      t.feeRecipient ?? ZeroAddress,
    ]],
  );
}

export interface CreateInput {
  requestId: bigint;
  presetId: bigint;
  validTimestamp: bigint;
  name: string;
  symbol: string;
  tokenUri?: string;
  maxSupply: bigint;
  saleAmount: bigint;
  raiseAmount: bigint;
  quoteAsset: string;
  compliance: ComplianceConfig;
  trade?: TradeConfig;
  /** Curve module params. The local curve takes none; set this if a fork curve schema needs some. */
  curveParams?: string;
  /** Create fee in quote units, if the target Core charges one. */
  createFee?: bigint;
}

const CREATE_ARGS_TUPLE =
  "tuple(uint256 requestId,uint256 presetId,uint256 validTimestamp,uint256 createFee,uint256 presaleQuote,bool antiSniperEnabled,address partner,tuple(string name,string symbol,string tokenUri,uint256 maxSupply,uint256 saleAmount,uint256 raiseAmount,address quoteAsset,bytes32 tokenSalt,bytes tokenParams,bytes vaultParams,bytes curveParams,bytes tradeParams,bytes migrateParams,bytes customDataParams) initParams)";

/** `OpenFourTypes.CreateTokenArgs`, encoded the same way as the official starter scripts. */
export function encodeCreateArgs(i: CreateInput): string {
  return coder.encode(
    [CREATE_ARGS_TUPLE],
    [[
      i.requestId,
      i.presetId,
      i.validTimestamp,
      i.createFee ?? 0n,
      0n,
      false,
      ZeroAddress,
      [
        i.name,
        i.symbol,
        i.tokenUri ?? "",
        i.maxSupply,
        i.saleAmount,
        i.raiseAmount,
        i.quoteAsset,
        ZeroHash,
        encodeComplianceConfig(i.compliance),
        "0x",
        i.curveParams ?? "0x",
        encodeTradeConfig(i.trade),
        "0x",
        "0x",
      ],
    ]],
  );
}

/** Core.signer authorisation for `createToken`, identical to the official starter's `signCreate`. */
export async function signCreate(coreSigner: Signer, caller: string, chainId: bigint, createArgs: string) {
  const digest = keccak256(
    solidityPacked(["string", "uint256", "address", "bytes32"], ["createOpenFourToken", chainId, caller, keccak256(createArgs)]),
  );
  return coreSigner.signMessage(getBytes(digest));
}
