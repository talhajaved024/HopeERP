"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { donorPhoneSchema, type DonorPhone, type DonorSession, type DonorAnnouncementList } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { tooManyRequests } from "@/features/donor-auth/api";
import { donorPost } from "@/lib/donor-client";
import { DONOR_LOGIN_URL } from "@/lib/donor-routes";
import { applyProblemToForm } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { isApiError } from "@/lib/problem";
import { SignOutButton } from "./donor-shell";
import { AnnouncementBanner } from "./donor-announcements";

export function DonorGate({ donor, announcements }: { donor: DonorSession; announcements: DonorAnnouncementList }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [waiting, setWaiting] = useState(donor.state === "pending_confirmation");
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<DonorPhone>({
    resolver: schemaResolver(donorPhoneSchema),
    defaultValues: { phone: "" },
  });
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [waiting, router]);

  async function update(phone?: DonorPhone) {
    if (!phone) setCancelling(true);
    try {
      const next = await donorPost<DonorSession>(phone ? "/me/phone" : "/me/link-request/cancel", phone);
      reset();
      if (next.state !== "active") setWaiting(next.state === "pending_confirmation");
      startRefresh(() => router.refresh());
    } catch (error) {
      if (isApiError(error) && error.status === 401) return window.location.assign(DONOR_LOGIN_URL);
      if (!applyProblemToForm(error, setError, ["phone"])) {
        setError("root", { message: tooManyRequests(error) ?? "We couldn't update your record. Please try again." });
      }
    } finally {
      setCancelling(false);
    }
  }

  const alert = errors.root && <FormAlert>{errors.root.message}</FormAlert>;
  if (waiting)
    return (
      <>
        <AnnouncementBanner list={announcements} />
        <Card className="mx-auto grid max-w-lg gap-4 p-5">
          <h1 className="font-display text-xl font-semibold">We&apos;re confirming your record</h1>
          <p className="text-sm">
            A donor record with this phone number already exists. HOPE Club will confirm it&apos;s yours; this usually
            takes a day or two. You&apos;ll see your donations here once it&apos;s confirmed.
          </p>
          {alert}
          <Button variant="secondary" loading={cancelling || refreshing} onClick={() => void update()}>
            Use a different number
          </Button>
        </Card>
      </>
    );

  return (
    <Dialog open>
      <DialogContent
        size="sm"
        hideClose
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Add your phone number</DialogTitle>
          <DialogDescription>
            We use it to find your donations. Use the number you gave HOPE Club when you donated.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form noValidate onSubmit={handleSubmit((values) => update(values))} className="grid gap-4 pb-2">
            {donor.linkRequest?.status === "rejected" && (
              <FormAlert>
                HOPE Club couldn&apos;t confirm the record for the number you gave.
                {donor.linkRequest.note && (
                  <p className="my-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{donor.linkRequest.note}</p>
                )}{" "}
                Please contact HOPE Club, or enter another number.
              </FormAlert>
            )}
            {alert}
            <Field label="Phone" required error={errors.phone?.message}>
              {(control) => (
                <Input {...control} type="tel" autoComplete="tel" placeholder="0300 1234567" {...register("phone")} />
              )}
            </Field>
            <div className="flex items-center justify-between gap-2">
              <SignOutButton />
              <Button type="submit" loading={isSubmitting || refreshing}>
                Continue
              </Button>
            </div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
