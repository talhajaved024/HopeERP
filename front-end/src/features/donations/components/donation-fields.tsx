import { SearchableSelect } from "@/components/ui/combobox";
import type { ChoiceProps } from "@/components/ui/choices";
import type { FieldErrors, UseFormRegisterReturn } from "react-hook-form";
import type { Donation } from "@hope/shared";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLookups } from "@/components/shell/lookups-context";
import type { useCampaigns } from "@/features/donations/hooks/use-donations";

type Fields = Pick<
  Donation,
  | "source"
  | "receivedVia"
  | "beneficiaryName"
  | "referenceCode"
  | "purpose"
  | "notes"
  | "campaignId"
>;

export function DonationFields({
  register,
  source,
  campaign,
  errors,
  campaigns,
  donation,
  latest,
}: {
  source: Pick<ChoiceProps, "name" | "ref" | "value" | "onBlur"> & { onChange: (value: string | null) => void };
  campaign: Pick<ChoiceProps, "name" | "ref" | "value" | "onBlur"> & { onChange: (value: string | null) => void };
  register: (name: keyof Fields) => UseFormRegisterReturn;
  errors: FieldErrors<Fields>;
  campaigns: ReturnType<typeof useCampaigns>;
  donation?: Donation;
  latest?: (name: keyof Fields, label?: string | null) => string | undefined;
}) {
  const { donationSources } = useLookups();
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Source"
          optional
          latest={latest?.("source", donation?.sourceLabel)}
          error={errors.source?.message}
          hint="Where the donation came from"
        >
          {(fieldControl) => (
            <SearchableSelect
              {...fieldControl}
              {...source}
              onChange={(value) => source.onChange(donation && !value ? null : value)}
            >
              <option value="">Not recorded</option>
              {donation?.source && !donationSources.some((s) => s.code === donation.source) && (
                <option value={donation.source}>{donation.sourceLabel ?? donation.source}</option>
              )}
              {donationSources.map((source) => (
                <option key={source.code} value={source.code}>
                  {source.label}
                </option>
              ))}
            </SearchableSelect>
          )}
        </Field>
        <Field
          label="Via HopeClub number"
          optional
          latest={latest?.("receivedVia")}
          error={errors.receivedVia?.message}
          hint="The club number it came in through"
        >
          {(fieldControl) => (
            <Input
              {...fieldControl}
              inputMode="tel"
              autoComplete="off"
              maxLength={40}
              className="tabular"
              {...register("receivedVia")}
            />
          )}
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Beneficiary name"
          optional
          latest={latest?.("beneficiaryName")}
          error={errors.beneficiaryName?.message}
          hint="Who it is given for or on behalf of"
        >
          {(fieldControl) => (
            <Input
              {...fieldControl}
              autoComplete="off"
              maxLength={160}
              {...register("beneficiaryName")}
            />
          )}
        </Field>
        <Field
          label="Reference code"
          optional
          latest={latest?.("referenceCode")}
          error={errors.referenceCode?.message}
          hint="e.g. DN-02, WD-01"
        >
          {(fieldControl) => (
            <Input
              {...fieldControl}
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              className="font-mono"
              {...register("referenceCode")}
            />
          )}
        </Field>
      </div>
      <Field
        label="Purpose"
        optional
        latest={latest?.("purpose")}
        error={errors.purpose?.message}
        hint="What the donor would like this to support. Printed on the receipt."
      >
        {(fieldControl) => (
          <Textarea {...fieldControl} rows={2} maxLength={500} {...register("purpose")} />
        )}
      </Field>
      <Field
        label="Notes"
        optional
        latest={latest?.("notes")}
        error={errors.notes?.message}
        hint="Internal remarks. Never printed on the receipt."
      >
        {(fieldControl) => (
          <Textarea {...fieldControl} rows={2} maxLength={1000} {...register("notes")} />
        )}
      </Field>
      <Field
        label="Campaign"
        optional
        latest={latest?.("campaignId", donation?.campaignName)}
        error={errors.campaignId?.message}
        hint={
          campaigns.isError
            ? "Campaigns couldn't be loaded; you can still save without one."
            : undefined
        }
      >
        {(fieldControl) => (
          <SearchableSelect
            {...fieldControl}
            disabled={campaigns.isPending}
            {...campaign}
            onChange={(value) => campaign.onChange(donation && !value ? null : value)}
          >
            <option value="">{campaigns.isPending ? "Loading campaigns…" : "No campaign"}</option>
            {donation?.campaignId && !campaigns.data?.data.some((c) => c.id === donation.campaignId) && (
              <option value={donation.campaignId}>{donation.campaignName ?? "Current campaign"}</option>
            )}
            {campaigns.data?.data.map((campaign) => (
              <option key={campaign.id} value={campaign.id}>
                {campaign.name}
              </option>
            ))}
          </SearchableSelect>
        )}
      </Field>
    </>
  );
}
