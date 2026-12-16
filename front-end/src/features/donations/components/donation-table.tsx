import Link from "@/components/shell/portal-link";
import type { Donation } from "@hope/shared";
import { CodeText } from "@/components/ui/code-text";
import { Money } from "@/components/ui/money";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate } from "@/lib/format";

/**
 * Compact, non-interactive donations table (dashboard, donor page). No client JS of its own,
 * so it can be rendered by Server Components.
 */
export function DonationTable({
  donations,
  caption,
  showDonor = true,
}: {
  donations: readonly Donation[];
  caption: string;
  showDonor?: boolean;
}) {
  return (
    <TableContainer>
      <Table>
        <TableCaption>{caption}</TableCaption>
        <TableHeader>
          <tr>
            <TableHead>Date</TableHead>
            {showDonor ? <TableHead>Donor</TableHead> : null}
            <TableHead className="hidden md:table-cell">Purpose</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-end">Amount</TableHead>
            <TableHead className="hidden text-end sm:table-cell">Remaining</TableHead>
          </tr>
        </TableHeader>
        <TableBody>
          {donations.map((donation) => (
            <TableRow key={donation.id}>
              <TableCell className="whitespace-nowrap">
                <Link
                  href={`/donations/${donation.id}`}
                  className="rounded-sm font-medium underline-offset-4 hover:text-primary-text hover:underline"
                >
                  {formatDate(donation.donationDate)}
                </Link>
              </TableCell>
              {showDonor ? (
                <TableCell>
                  <div className="min-w-32">
                    <Link
                      href={`/donors/${donation.donorId}`}
                      className="rounded-sm underline-offset-4 hover:text-primary-text hover:underline"
                    >
                      {donation.donorName}
                    </Link>
                    <p>
                      <CodeText className="text-xs text-muted">{donation.donorCode}</CodeText>
                    </p>
                  </div>
                </TableCell>
              ) : null}
              <TableCell className="hidden max-w-64 md:table-cell">
                <p className="truncate">{donation.purpose ?? <span className="text-muted">—</span>}</p>
                {donation.campaignName ? <p className="truncate text-xs text-muted">{donation.campaignName}</p> : null}
              </TableCell>
              <TableCell>
                <StatusBadge status={donation.status} />
              </TableCell>
              <TableCell className="text-end">
                <Money amount={donation.amount} currency={donation.currency} className="font-medium" />
              </TableCell>
              <TableCell className="hidden text-end sm:table-cell">
                <Money
                  amount={donation.amountRemaining}
                  currency={donation.currency}
                  muted={donation.status === "paid"}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
