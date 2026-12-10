import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Clean slate skeleton placeholder used across inbox and dispatch loading states.
 */
function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "animate-pulse rounded-md bg-slate-200/80 dark:bg-slate-800/80",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };
