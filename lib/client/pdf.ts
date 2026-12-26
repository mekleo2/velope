function escapePdf(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function buildReceiptPdf(lines: string[]) {
  const commands = ["BT", "/F1 11 Tf", "48 780 Td", "16 TL"];
  lines.slice(0, 42).forEach((line, index) => {
    const text = escapePdf(line.slice(0, 110));
    commands.push(index === 0 ? `(${text}) Tj` : `T* (${text}) Tj`);
  });
  commands.push("ET");
  const stream = commands.join("\n");
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Count 1 /Kids [3 0 R] >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(pdf.length);
    pdf += `${object}\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let index = 1; index < offsets.length; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([pdf], { type: "application/pdf" });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function fileSlug(name?: string | null) {
  return (name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 12)
    .replace(/-+$/g, "");
}

function fileStamp(now = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${String(now.getFullYear()).slice(2)}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

export function vaultDownloadName(address?: string | null, pocketName?: string | null) {
  const slug = fileSlug(pocketName);
  const hex = (address ?? "").replace(/^0x/i, "").slice(0, 4).toLowerCase();
  const base = slug || (hex ? `vp-${hex}` : "vp");
  return `${base}-${fileStamp()}.vpvault`;
}

export function receiptDownloadName(pocketName?: string | null, txHash?: string | null) {
  const slug = fileSlug(pocketName);
  const tx4 = (txHash ?? "").replace(/^0x/i, "").slice(-4).toLowerCase().replace(/[^a-z0-9]/g, "") || "tx";
  return `${slug || "vp"}-rcpt-${fileStamp()}-${tx4}.json`;
}

export async function offerVaultFile(payload: unknown, filename = "velope.vpvault") {
  const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
  const file = new File([blob], filename, { type: "application/json" });
  try {
    if (typeof navigator.share === "function" && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: "Velope backup" });
      return;
    }
  } catch (reason) {
    if (reason instanceof Error && reason.name === "AbortError") return;
  }
  downloadBlob(blob, filename);
}
