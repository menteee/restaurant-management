const baseUrl = process.env.API_URL ?? 'http://localhost:4000';
const webUrl = process.env.WEB_URL ?? 'http://localhost:5173';

const res = await fetch(`${baseUrl}/v1/tables`);
if (!res.ok) {
  console.error(`Failed to fetch tables from ${baseUrl}: ${res.status}`);
  process.exit(1);
}
const { tables, branch } = await res.json();
console.log(`QR Manifest for ${branch.name}\n`);
for (const t of tables) {
  console.log(`${t.code.padEnd(4)} (${t.capacity} seats) -> ${webUrl}/#guest?qr=${encodeURIComponent(t.qrToken)}`);
}
