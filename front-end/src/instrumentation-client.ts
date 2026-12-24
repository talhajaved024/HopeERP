import { config } from "zod/v4/core";

// Production CSP forbids dynamic code generation. Use Zod's interpreter from
// the start, before any form schema can probe for Function() during hydration.
config({ jitless: true });
