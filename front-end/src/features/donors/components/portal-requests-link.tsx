"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "@/components/shell/portal-link";
import { Button } from "@/components/ui/button";
import { requestPageOptions } from "../api";

export function PortalRequestsLink() {
  const { data } = useQuery(requestPageOptions("pending", null));
  return (
    <Button asChild variant="secondary">
      <Link href="/donors/link-requests">
        Portal requests{data?.data.length ? ` (${data.data.length}${data.nextCursor ? "+" : ""})` : ""}
      </Link>
    </Button>
  );
}
