import { Children, isValidElement, type ComponentProps, type ReactNode } from "react";

export type ChoiceProps = Omit<ComponentProps<"button">, "value" | "defaultValue" | "onChange"> & {
  value?: string | number | null;
  defaultValue?: string;
  onChange?: (value: string) => void;
  required?: boolean;
};

export interface Choice {
  value: string;
  label: string;
  disabled?: boolean;
}

/** Read declarative option children as data. Neither control mounts them in the DOM. */
export function choices(children: ReactNode): Choice[] {
  return Children.toArray(children).map((child) => {
    if (!isValidElement<ComponentProps<"option">>(child) || child.type !== "option")
      throw new Error("Expected option children");
    const { value, children: text, disabled } = child.props;
    return { value: String(value), label: Children.toArray(text).join(""), disabled };
  });
}
