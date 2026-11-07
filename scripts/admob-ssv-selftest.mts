// Checks AdMob reward-callback signature verification with a locally
// generated ECDSA key (same curve and encoding Google uses).
// Run: npm run test:admob-ssv
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { verifyAdmobQuery } from "../lib/admob-ssv.ts";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
const lookup = async (id: string) => (id === "1234" ? pem : undefined);

function signed(message: string, keyId = "1234") {
  const sig = sign("sha256", Buffer.from(message), privateKey).toString("base64url");
  return `?${message}&signature=${sig}&key_id=${keyId}`;
}

const message =
  "ad_network=5450213213286189855&ad_unit=7914513916&reward_amount=1&reward_item=Reward&timestamp=1730000000000&transaction_id=abc123&user_id=0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f";

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`ok - ${name}`);
}

await test("valid signature returns the params", async () => {
  const params = await verifyAdmobQuery(signed(message), lookup);
  assert.equal(params?.get("transaction_id"), "abc123");
  assert.equal(params?.get("user_id"), "0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f");
});

await test("tampered user_id is rejected", async () => {
  const query = signed(message).replace("user_id=0f8c", "user_id=1f8c");
  assert.equal(await verifyAdmobQuery(query, lookup), null);
});

await test("unknown key id is rejected", async () => {
  assert.equal(await verifyAdmobQuery(signed(message, "999"), lookup), null);
});

await test("missing signature is rejected", async () => {
  assert.equal(await verifyAdmobQuery(`?${message}`, lookup), null);
});

await test("garbage signature is rejected without throwing", async () => {
  assert.equal(await verifyAdmobQuery(`?${message}&signature=!!!&key_id=1234`, lookup), null);
});

await test("console test request (no user_id) still verifies", async () => {
  const params = await verifyAdmobQuery(signed("ad_network=1&ad_unit=7914513916&timestamp=1"), lookup);
  assert.equal(params?.get("user_id"), null);
});

console.log(`\n${passed} tests passed`);
