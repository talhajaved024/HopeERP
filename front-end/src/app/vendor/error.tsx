"use client";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form";

export default function VendorError({ reset }: { reset: () => void }) {
  return <><FormAlert>We couldn’t open this page. Check your connection.</FormAlert><Button onClick={reset}>Try again</Button></>;
}
