#!/usr/bin/env node
// 공간 카드 품질 확인용. 개발 서버(npm run dev)를 켠 상태에서:
//   node scripts/test-scan-space.mjs test-spaces/kitchen "홈카페를 하고 싶어"
// 폴더 안의 jpg/png/webp(최대 6장, 이름순)를 /api/scan-space로 보내고 결과를 보기 좋게 찍는다.
// 사진 한 장은 5MB 이하여야 한다(폰 원본이 크면 줄여서 넣기).
import fs from "node:fs";
import path from "node:path";

const [dir, goal = ""] = process.argv.slice(2);
if (!dir) {
  console.error('usage: node scripts/test-scan-space.mjs <folder> ["하고 싶은 일"]');
  process.exit(1);
}
const base = process.env.SCAN_BASE ?? "http://localhost:3000";
const types = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const files = fs
  .readdirSync(dir)
  .filter((f) => types[path.extname(f).toLowerCase()])
  .sort()
  .slice(0, 6);
if (files.length === 0) {
  console.error(`${dir} 에 사진이 없어요.`);
  process.exit(1);
}
const images = files.map((f) => ({
  mediaType: types[path.extname(f).toLowerCase()],
  data: fs.readFileSync(path.join(dir, f)).toString("base64"),
}));
files.forEach((f, i) => console.log(`장면 ${i}: ${f}`));

const t0 = Date.now();
const res = await fetch(`${base}/api/scan-space`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ images, goal }),
});
const json = await res.json();
const sec = ((Date.now() - t0) / 1000).toFixed(1);
if (!res.ok) {
  console.error(`실패 (${res.status}, ${sec}s): ${json.error}`);
  process.exit(1);
}
console.log(`\n${json.summary}   (${sec}s)${goal ? `\n하고 싶은 일: ${goal}` : ""}`);
console.log(`\n[있는 것 ${json.items.length}]`);
for (const it of json.items) {
  const w = it.where;
  console.log(`- ${it.name}  (장면${w.frame} @${w.x.toFixed(2)},${w.y.toFixed(2)})  ${it.note}`);
  console.log(`    ${it.traits.join(" · ")}`);
}
console.log(`\n[공간 조건 ${json.conditions.length}]`);
for (const c of json.conditions) console.log(`- ${c.kind}: ${c.detail}${c.frame !== null ? ` (장면${c.frame})` : ""}`);
console.log(`\n[모르는 것]`);
for (const u of json.unknowns) console.log(`- ${u.ask === "show" ? "📷" : "💬"} ${u.question}`);
if (process.argv.includes("--json")) console.log("\n" + JSON.stringify(json, null, 2));
