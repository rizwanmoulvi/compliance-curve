import { parseAbi } from "viem";

/** IOpenFourCurveModule subset (fork bonding curve and the local stand-in share it). */
export const curveAbi = parseAbi([
  "function getLastPrice(address token, uint256 remainingForSale, uint256 totalRaised) view returns (uint256)",
  "function getInitialPrice() view returns (uint256)",
  "function descriptor() view returns (bytes8 tagId, string tag, string version)",
]);

/** Real OpenFourTools estimates are non-view; they are called with eth_call (simulate). */
export const toolsEstimateAbi = parseAbi([
  "struct TradeEstimate { uint256 curveQuote; uint256 totalFee; uint256 userPays; uint256 userReceives; uint256 tokenAmount; uint256 executionPrice; }",
  "function estimateBuy(address token, address trader, uint256 amount, uint256 options, bytes proof) returns (TradeEstimate)",
  "function estimateSell(address token, address trader, uint256 amount, uint256 options, bytes proof) returns (TradeEstimate)",
]);

export const coreSignerAbi = parseAbi(["function signer() view returns (address)"]);

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
