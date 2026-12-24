"use client";

import { createContext } from "react";

/** The document nonce stays with the root layout across client navigations. */
export const PageNonce = createContext<string | undefined>(undefined);
