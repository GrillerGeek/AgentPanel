import type { ComponentProps } from "react";

/**
 * A text button. Use "primary" for the one main action in a view, "danger" to
 * confirm something destructive, and "standard" or "quiet" for the rest.
 */
export function Button({ variant = "standard", type = "button", className, ...props }: ComponentProps<"button"> & {
  variant?: "primary" | "standard" | "quiet" | "danger";
}) {
  return <button type={type} className={`btn btn-${variant}${className ? ` ${className}` : ""}`} {...props} />;
}
