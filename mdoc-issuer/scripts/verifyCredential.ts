import { readFileSync } from "node:fs";
import { extractCredential, verifyCredential } from "../src/verification";

const [responsePath = ".verify/response.json", requestPath] =
  process.argv.slice(2);

const credential = extractCredential(readFileSync(responsePath, "utf8"));
const request =
  requestPath === undefined
    ? undefined
    : (JSON.parse(readFileSync(requestPath, "utf8")) as unknown);

const failures = verifyCredential(credential, request);

if (failures.length > 0) {
  console.error(`credential invalid:\n- ${failures.join("\n- ")}`);
  process.exitCode = 1;
} else {
  console.log(
    request === undefined
      ? "credential valid"
      : "credential valid and matches the request",
  );
}
