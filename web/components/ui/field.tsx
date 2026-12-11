// shadcn's Field on Taskdesk's tokens: stacks a Label (or FieldTitle for non-labelable controls like Select), the
// control, an optional quiet description, and an inline error. Built on Radix Label (./label.tsx) and Tailwind v4.
import type { ComponentProps } from "react";
import type { VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils.ts";
import { fieldErrorMessages, fieldVariants, type FieldErrorInput } from "../../ui/field.ts";
import { Label } from "./label.tsx";

export { fieldVariants, fieldErrorMessages, type FieldErrorInput };

export function FieldGroup({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="field-group" className={cn("flex w-full flex-col gap-4", className)} {...props} />;
}

export function Field({ className, orientation = "vertical", invalid = false, ...props }: ComponentProps<"div"> & VariantProps<typeof fieldVariants> & { invalid?: boolean }) {
  return <div role="group" data-slot="field" data-orientation={orientation} data-invalid={invalid || undefined} className={cn(fieldVariants({ orientation }), className)} {...props} />;
}

export function FieldLabel({ className, required = false, children, ...props }: ComponentProps<typeof Label> & { required?: boolean }) {
  return (
    <Label data-slot="field-label" className={cn("w-fit gap-1 text-ink-muted group-data-[invalid=true]/field:text-destructive", className)} {...props}>
      {children}
      {required && <span className="text-destructive" aria-hidden="true">*</span>}
    </Label>
  );
}

/** A non-<label> heading for controls that must not sit inside a <label> (such as <Select> or <RadioGroup>). */
export function FieldTitle({ className, required = false, children, ...props }: ComponentProps<"div"> & { required?: boolean }) {
  return (
    <div data-slot="field-title" className={cn("flex w-fit items-center gap-1 text-13 font-medium text-ink-muted select-none group-data-[invalid=true]/field:text-destructive", className)} {...props}>
      {children}
      {required && <span className="text-destructive" aria-hidden="true">*</span>}
    </div>
  );
}

export function FieldDescription({ className, ...props }: ComponentProps<"p">) {
  return <p data-slot="field-description" className={cn("text-xs leading-normal text-ink-muted", className)} {...props} />;
}

export function FieldError({ className, children, errors, ...props }: ComponentProps<"div"> & { errors?: readonly FieldErrorInput[] }) {
  const messages = children ? [] : fieldErrorMessages(errors);
  if (!children && messages.length === 0) return null;
  return (
    <div role="alert" data-slot="field-error" className={cn("text-xs leading-normal text-destructive", className)} {...props}>
      {children ?? (messages.length === 1 ? messages[0] : (
        <ul className="ml-4 flex list-disc flex-col gap-1">
          {messages.map((m) => <li key={m}>{m}</li>)}
        </ul>
      ))}
    </div>
  );
}
