/**
 * Proves that the virus scanner works: a harmless file passes, and the standard EICAR test file (not a virus;
 * every scanner reports it) is found. Used by deploy/hostinger/smoke.sh, and by hand on the server:
 *   "${hope[@]}" run --rm -T --no-deps api-a dist/check-scanner.js
 */
import { clamdScanner } from "../src/lib/virus-scan";

const url = process.env.CLAMAV_URL;
if (!url) throw new Error("CLAMAV_URL is not set");
const scan = clamdScanner(url);
// In two parts, so that antivirus programs don't remove this script.
const eicar = Buffer.from(["X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-", "STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(""));
const harmless = await scan(Buffer.from("%PDF-1.4\n%%EOF\n"));
const infected = await scan(eicar);
if (!harmless.clean || infected.clean) throw new Error(`Unexpected result: ${JSON.stringify({ harmless, infected })}`);
console.log(`Virus scanner works (test file found as ${infected.signature})`);
