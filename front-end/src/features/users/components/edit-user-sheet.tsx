"use client";

import { Switch } from "@/components/ui/switch";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Info } from "lucide-react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { userUpdateSchema, type AdminUser, type UserRole, type UserUpdate } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { useLookups, type LookupHelpers } from "@/components/shell/lookups-context";
import { AvatarPicker, avatarKeyFor, toastAvatarProblem, type AvatarChoice } from "@/features/users/components/avatar-picker";
import { ResetPasswordDialog } from "./reset-password-dialog";
import { useUpdateUser } from "@/features/users/hooks/use-users";

/** Form values = the shared schema's input (every field optional, as in the PATCH body). */
type EditFormValues = UserUpdate;

interface ResolvedValues {
  fullName: string;
  role: UserRole;
  isActive: boolean;
}

const FIELDS = ["fullName", "role", "isActive"] as const;

interface EditUserSheetProps {
  /** The user to edit; null keeps the sheet closed. */
  user: AdminUser | null;
  /** True when `user` is the signed-in admin: role and status are then locked. */
  isSelf: boolean;
  onOpenChange: (open: boolean) => void;
}

export function EditUserSheet({ user, isSelf, onOpenChange }: EditUserSheetProps) {
  return (
    <Sheet open={user !== null} onOpenChange={onOpenChange}>
      <SheetContent>
        {user ? <EditUserForm user={user} isSelf={isSelf} onClose={() => onOpenChange(false)} /> : null}
      </SheetContent>
    </Sheet>
  );
}

/** Only the fields that actually changed are sent. */
function diff(user: AdminUser, values: ResolvedValues, isSelf: boolean): UserUpdate {
  const patch: UserUpdate = {};
  if (values.fullName !== user.fullName) patch.fullName = values.fullName;
  if (!isSelf && values.role !== user.role) patch.role = values.role;
  if (!isSelf && values.isActive !== user.isActive) patch.isActive = values.isActive;
  return patch;
}

function confirmCopy(
  user: AdminUser,
  patch: UserUpdate,
  { roleLabel, role: roleInfo }: LookupHelpers,
): { title: string; description: string; label: string; destructive: boolean } {
  const deactivating = patch.isActive === false;
  const roleChange = patch.role !== undefined;
  if (deactivating) {
    return {
      title: `Deactivate ${user.fullName}?`,
      description: `They will be signed out everywhere and will not be able to sign in until the account is reactivated.${
        roleChange ? ` Their role also changes to ${roleLabel(patch.role ?? user.role)}.` : ""
      }${user.assistantSince ? " Their appointment as Assistant Manager ends." : ""} Their past activity stays in the audit log.`,
      label: "Deactivate user",
      destructive: true,
    };
  }
  const next = patch.role ?? user.role;
  return {
    title: `Change role to ${roleLabel(next)}?`,
    description: `${user.fullName} moves from ${roleLabel(user.role)} to ${roleLabel(next)} and is signed out everywhere so the new permissions apply.${
      roleInfo(next)?.mfaRequired && !user.mfaEnrolled ? " They will have to set up an authenticator app at the next sign-in." : ""
    }`,
    label: "Change role",
    destructive: false,
  };
}

function EditUserForm({ user, isSelf, onClose }: { user: AdminUser; isSelf: boolean; onClose: () => void }) {
  const update = useUpdateUser();
  const lookups = useLookups();
  // Roles the signed-in administrator may assign (from the database), plus the current one.
  const roleOptions = lookups.roles.some((r) => r.code === user.role)
    ? lookups.roles
    : [{ code: user.role, label: user.roleLabel, description: "", mfaRequired: false, isSuper: false }, ...lookups.roles];
  const [resetOpen, setResetOpen] = useState(false);
  const [pending, setPending] = useState<UserUpdate | null>(null);
  const [avatar, setAvatar] = useState<AvatarChoice>({ kind: "keep" });

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<EditFormValues, unknown, UserUpdate>({
    resolver: zodResolver(userUpdateSchema),
    defaultValues: { fullName: user.fullName, role: user.role, isActive: user.isActive },
  });
  // Disabled controls (own account) report undefined: fall back to the stored values.
  const role = useWatch({ control, name: "role" }) ?? user.role;
  const isActive = useWatch({ control, name: "isActive" }) ?? user.isActive;

  const save = async (patch: UserUpdate) => {
    let avatarKey: string | null | undefined;
    try {
      avatarKey = await avatarKeyFor(avatar);
    } catch (error) {
      setPending(null);
      toastAvatarProblem(error);
      return;
    }
    try {
      const body = avatarKey === undefined ? patch : { ...patch, avatarKey };
      const saved = await update.mutateAsync({ id: user.id, body });
      toast.success("User updated", { description: `${saved.fullName} · ${saved.roleLabel}` });
      setPending(null);
      onClose();
    } catch (error) {
      setPending(null);
      if (applyProblemToForm(error, setError, FIELDS) === 0) toastProblem(error, "Couldn't update the user");
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    const patch = diff(user, { fullName: values.fullName ?? user.fullName, role: values.role ?? user.role, isActive: values.isActive ?? user.isActive }, isSelf);
    if (Object.keys(patch).length === 0 && avatar.kind === "keep") {
      onClose();
      return;
    }
    // Role changes and deactivation sign the user out everywhere: ask first.
    if (patch.role !== undefined || patch.isActive === false) {
      setPending(patch);
      return;
    }
    await save(patch);
  });

  const copy = pending ? confirmCopy(user, pending, lookups) : null;
  const roleInfo = lookups.role(role);

  return (
    <>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col" aria-label="Edit user">
        <SheetHeader>
          <SheetTitle>Edit user</SheetTitle>
          <SheetDescription>{user.email}</SheetDescription>
        </SheetHeader>

        <SheetBody className="flex flex-col gap-4">
          {isSelf ? (
            <FormAlert tone="info" icon={<Info aria-hidden="true" />} title="This is your own account">
              You can&apos;t change your own role or deactivate yourself. Ask another administrator if this needs
              to change.
            </FormAlert>
          ) : null}

          <AvatarPicker name={user.fullName} currentUrl={user.avatarUrl} choice={avatar} onChange={setAvatar} disabled={isSubmitting} />

          <Field label="Full name" required error={errors.fullName?.message}>
            {(fieldControl) => <Input {...fieldControl} autoComplete="off" {...register("fullName")} />}
          </Field>

          <Field
            label="Role"
            required
            error={errors.role?.message}
            hint={
              isSelf
                ? "Locked for your own account."
                : `${roleInfo?.description ?? ""}${roleInfo?.mfaRequired ? " Requires two-step verification." : ""}`.trim()
            }
          >
            {(fieldControl) => (
              <Controller
                name="role"
                control={control}
                render={({ field }) => (
                  <Select {...fieldControl} disabled={isSelf} {...field}>
                    {roleOptions.map((option) => (
                      <option key={option.code} value={option.code}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                )}
              />
            )}
          </Field>

          <Field
            label="Account status"
            error={errors.isActive?.message}
            hint={
              isSelf
                ? "Locked for your own account."
                : isActive
                  ? "The user can sign in."
                  : "The user cannot sign in. Saving signs them out everywhere."
            }
          >
            {(fieldControl) => (
              <label className="flex w-fit cursor-pointer items-center gap-2.5 text-sm has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
                <Controller
                  name="isActive"
                  control={control}
                  render={({ field: { value, onChange, ...field } }) => (
                    <Switch
                      {...fieldControl}
                      {...field}
                      disabled={isSelf}
                      checked={value}
                      onCheckedChange={onChange}
                    />
                  )}
                />
                <span>{isActive ? "Active" : "Inactive"}</span>
              </label>
            )}
          </Field>

          {user.isActive && !user.invitation && (
            <section className="space-y-2 border-t border-border pt-4">
              <h3 className="text-sm font-semibold">Password</h3>
              <p className="wrap-anywhere text-sm text-muted">Send a link to {user.email} to choose a new password.</p>
              <Button type="button" variant="secondary" disabled={isSubmitting} onClick={() => setResetOpen(true)}>
                Send password reset email
              </Button>
            </section>
          )}
        </SheetBody>

        <SheetFooter>
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" loading={isSubmitting && !pending}>
            Save changes
          </Button>
        </SheetFooter>
      </form>

      <ResetPasswordDialog user={resetOpen ? user : null} isSelf={isSelf} onOpenChange={setResetOpen} />
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={copy?.title ?? ""}
        description={copy?.description ?? ""}
        confirmLabel={copy?.label ?? "Confirm"}
        destructive={copy?.destructive ?? false}
        loading={update.isPending}
        onConfirm={() => pending && void save(pending)}
      />
    </>
  );
}
