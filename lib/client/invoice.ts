import type { TokenInfo } from "@/lib/types";
import { downloadBlob } from "@/lib/client/pdf";

const MAJORS = new Set(["USDC", "USDT", "DAI", "ETH", "WETH", "BTC", "WBTC", "SOL", "BNB", "BUSD", "FDUSD"]);

export function networkLabel(blockchain: string) {
  const value = blockchain.toLowerCase();
  if (value === "bsc" || value === "bnb") return "BNB Smart Chain";
  if (value === "eth" || value === "ethereum") return "Ethereum";
  if (value === "base") return "Base";
  if (value === "arb" || value === "arbitrum") return "Arbitrum";
  if (value === "sol" || value === "solana") return "Solana";
  if (value === "zec" || value === "zcash") return "Zcash";
  return blockchain ? blockchain.toUpperCase() : "Shared EVM";
}

function rank(token: TokenInfo) {
  const symbol = token.symbol.toUpperCase();
  const chain = token.blockchain.toLowerCase();
  if (symbol === "USDC" && chain === "bsc") return 0;
  if (symbol === "USDT" && chain === "bsc") return 1;
  if (symbol === "BNB" && chain === "bsc") return 2;
  if (chain === "bsc") return 10;
  if (MAJORS.has(symbol)) return 20;
  return 40;
}

export function invoiceTokens(tokens: TokenInfo[]) {
  return tokens
    .filter((token) => token.assetId && token.symbol && !/\(DEPRECATED\)|deprecated/i.test(`${token.assetId} ${token.symbol}`))
    .slice()
    .sort((left, right) => rank(left) - rank(right) || left.symbol.localeCompare(right.symbol) || left.blockchain.localeCompare(right.blockchain));
}

export function bscToken(tokens: TokenInfo[], symbol: string) {
  return invoiceTokens(tokens).find((token) => token.symbol.toUpperCase() === symbol && token.blockchain.toLowerCase() === "bsc") ?? null;
}

const SWAP_MAJORS = ["ETH", "WETH", "BTC", "WBTC", "SOL", "ZEC", "NEAR", "USDC", "USDT"];
const SWAP_CHAINS = new Set(["eth", "ethereum", "base", "arb", "arbitrum", "sol", "solana", "zec", "zcash", "near", "btc"]);

function swapRank(token: TokenInfo) {
  const symbol = token.symbol.toUpperCase();
  const chain = token.blockchain.toLowerCase();
  if (symbol === "BNB" && chain === "bsc") return 0;
  if (symbol === "USDT" && chain === "bsc") return 1;
  if (symbol === "USDC" && chain === "bsc") return 2;
  if (chain === "bsc") return 10;
  const major = SWAP_MAJORS.indexOf(symbol);
  if (major >= 0 && SWAP_CHAINS.has(chain)) return 20 + major;
  if (major >= 0) return 40 + major;
  return 80;
}

export function swapTokens(tokens: TokenInfo[], exclude = "") {
  return invoiceTokens(tokens)
    .filter((token) => token.assetId !== exclude)
    .slice()
    .sort((left, right) => swapRank(left) - swapRank(right) || left.symbol.localeCompare(right.symbol) || left.blockchain.localeCompare(right.blockchain));
}

export function findSwapToken(tokens: TokenInfo[], symbol: string, chains: string[] = []) {
  const matches = swapTokens(tokens).filter((token) => token.symbol.toUpperCase() === symbol);
  return matches.find((token) => chains.includes(token.blockchain.toLowerCase())) ?? matches[0] ?? null;
}

function roundRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.arcTo(x + width, y, x + width, y + height, radius);
  context.arcTo(x + width, y + height, x, y + height, radius);
  context.arcTo(x, y + height, x, y, radius);
  context.arcTo(x, y, x + width, y, radius);
  context.closePath();
}

export async function downloadInvoicePng(input: { link: string; amount: string; symbol: string; network: string; memo: string; address: string }) {
  const QR = await import("qrcode");
  const qrUrl = await QR.toDataURL(input.link, { margin: 1, width: 320, color: { dark: "#1c1406", light: "#ffffff" } });
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 1040;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not draw the invoice card.");
  context.fillStyle = "#1c2318";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.textAlign = "center";
  context.fillStyle = "#e0a43a";
  context.font = "56px Georgia, serif";
  context.fillText("Velope", 360, 88);
  context.fillStyle = "#f4f1e8";
  context.font = "32px sans-serif";
  context.fillText(`${input.amount || "Open amount"} ${input.symbol}`, 360, 150);
  context.fillStyle = "#b7b1a3";
  context.font = "22px sans-serif";
  context.fillText(input.network, 360, 188);
  if (input.memo) context.fillText(input.memo.slice(0, 64), 360, 226);
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("The QR image did not render."));
    image.src = qrUrl;
  });
  roundRect(context, 176, 260, 368, 368, 28);
  context.fillStyle = "#ffffff";
  context.fill();
  context.drawImage(image, 200, 284, 320, 320);
  context.fillStyle = "#f4f1e8";
  context.font = "18px ui-monospace, monospace";
  context.fillText(input.address, 360, 680);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The invoice card could not be saved.");
  downloadBlob(blob, "velope-invoice.png");
}
