"use client";

import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import { imageUpdateSchema, type ImageUpdate, type ProjectVideo } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { bffPatch } from "@/lib/bff-client";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { projectKeys, projectPaths } from "../api";

export function VideoCaption({ video }: { video: ProjectVideo }) {
  const client = useQueryClient();
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<{ caption: string }, unknown, ImageUpdate>({
    resolver: schemaResolver(imageUpdateSchema), defaultValues: { caption: video.caption ?? "" },
  });
  const save = handleSubmit(async values => {
    try {
      await bffPatch<ProjectVideo>(projectPaths.videos(video.projectId) + "/" + video.id, { caption: values.caption || null });
      toast.success("Caption saved");
    } catch (error) {
      if (!applyProblemToForm(error, setError, ["caption"])) toastProblem(error);
    } finally {
      void client.invalidateQueries({ queryKey: projectKeys.videos(video.projectId) });
    }
  });
  return (
    <form className="mt-4 grid gap-2 pb-3" onSubmit={save} noValidate>
      <Field label="Caption" optional error={errors.caption?.message}>
        {control => <Input {...control} {...register("caption")} />}
      </Field>
      <Button className="justify-self-end" type="submit" loading={isSubmitting}>Save caption</Button>
    </form>
  );
}
