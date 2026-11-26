import { encodeAbiParameters, encodePacked, keccak256, type Address, type Hex } from "viem";

/** Mirrors `ComplianceToken.ComplianceConfig` (token module params). */
export interface ComplianceConfig {
  identityRegistry: Address;
  complianceAgent: Address;
  requireVerification: boolean;
  maxBalance: bigint;
  maxHolders: bigint;
  restrictedCountries: number[];
  transferPolicy: number;
}

/** Mirrors `ComplianceTradeModule.TradeConfig`. */
export interface TradeConfig {
  maxBuyPerTx: bigint;
  maxSellPerTx: bigint;
  maxCumulativeBuy: bigint;
  buyFeeBps: number;
  sellFeeBps: number;
  feeRecipient: Address;
}

export const encodeCompliance = (c: ComplianceConfig) =>
  encodeAbiParameters(
    [{ type: "tuple", components: [
      { type: "address" }, { type: "address" }, { type: "bool" }, { type: "uint256" }, { type: "uint256" }, { type: "uint16[]" }, { type: "uint8" },
    ] }],
    [[c.identityRegistry, c.complianceAgent, c.requireVerification, c.maxBalance, c.maxHolders, c.restrictedCountries, c.transferPolicy]],
  );

export const encodeTrade = (t: TradeConfig) =>
  encodeAbiParameters(
    [{ type: "tuple", components: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint16" }, { type: "uint16" }, { type: "address" }] }],
    [[t.maxBuyPerTx, t.maxSellPerTx, t.maxCumulativeBuy, t.buyFeeBps, t.sellFeeBps, t.feeRecipient]],
  );

const CREATE_ARGS = [
  {
    type: "tuple",
    components: [
      { name: "requestId", type: "uint256" },
      { name: "presetId", type: "uint256" },
      { name: "validTimestamp", type: "uint256" },
      { name: "createFee", type: "uint256" },
      { name: "presaleQuote", type: "uint256" },
      { name: "antiSniperEnabled", type: "bool" },
      { name: "partner", type: "address" },
      {
        name: "initParams",
        type: "tuple",
        components: [
          { name: "name", type: "string" },
          { name: "symbol", type: "string" },
          { name: "tokenUri", type: "string" },
          { name: "maxSupply", type: "uint256" },
          { name: "saleAmount", type: "uint256" },
          { name: "raiseAmount", type: "uint256" },
          { name: "quoteAsset", type: "address" },
          { name: "tokenSalt", type: "bytes32" },
          { name: "tokenParams", type: "bytes" },
          { name: "vaultParams", type: "bytes" },
          { name: "curveParams", type: "bytes" },
          { name: "tradeParams", type: "bytes" },
          { name: "migrateParams", type: "bytes" },
          { name: "customDataParams", type: "bytes" },
        ],
      },
    ],
  },
] as const;

export interface CreateForm {
  presetId: bigint;
  name: string;
  symbol: string;
  tokenUri: string;
  maxSupply: bigint;
  saleAmount: bigint;
  raiseAmount: bigint;
  quoteAsset: Address;
  compliance: ComplianceConfig;
  trade: TradeConfig;
}

/** `OpenFourTypes.CreateTokenArgs`, same layout as the official starter scripts. */
export function encodeCreateArgs(f: CreateForm, now = Math.floor(Date.now() / 1000)): Hex {
  return encodeAbiParameters(CREATE_ARGS, [
    {
      requestId: BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000)),
      presetId: f.presetId,
      validTimestamp: BigInt(now + 1800),
      createFee: 0n,
      presaleQuote: 0n,
      antiSniperEnabled: false,
      partner: "0x0000000000000000000000000000000000000000",
      initParams: {
        name: f.name,
        symbol: f.symbol,
        tokenUri: f.tokenUri,
        maxSupply: f.maxSupply,
        saleAmount: f.saleAmount,
        raiseAmount: f.raiseAmount,
        quoteAsset: f.quoteAsset,
        tokenSalt: "0x0000000000000000000000000000000000000000000000000000000000000000",
        tokenParams: encodeCompliance(f.compliance),
        vaultParams: "0x",
        curveParams: "0x",
        tradeParams: encodeTrade(f.trade),
        migrateParams: "0x",
        customDataParams: "0x",
      },
    },
  ]);
}

/** Digest Core.signer signs for `createToken` (as in the official starter's `signCreate`). */
export const createDigest = (chainId: number, caller: Address, createArgs: Hex) =>
  keccak256(encodePacked(["string", "uint256", "address", "bytes32"], ["createOpenFourToken", BigInt(chainId), caller, keccak256(createArgs)]));

/** Small on-chain metadata document (ERC-1046 style) so the demo needs no IPFS. */
export function metadataUri(m: { name: string; symbol: string; description: string; image: string }) {
  const json = JSON.stringify({ name: m.name, symbol: m.symbol, description: m.description, image: m.image || undefined });
  return `data:application/json;base64,${btoa(unescape(encodeURIComponent(json)))}`;
}
