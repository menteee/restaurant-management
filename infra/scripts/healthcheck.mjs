const url = process.env.HEALTH_URL ?? 'http://localhost:4000/health';
const res = await fetch(url);
if (!res.ok) {
  console.error(`Health check failed: ${res.status}`);
  process.exit(1);
}
const body = await res.json();
console.log(JSON.stringify(body));
