import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { FlowBar } from "../../components/FlowBar";

export function HuyChatHeader({
  flowOpen,
  inlinePanel,
  children,
}: {
  flowOpen: boolean;
  inlinePanel: boolean;
  children: ReactNode;
}) {
  if (flowOpen) {
    return (
      <div className={cn("h-full min-w-0 flex-1", inlinePanel ? "pr-8" : "pr-28 sm:pr-24")}>
        <FlowBar />
      </div>
    );
  }
  // Below sm the touch targets need an extra rem beyond ChatHeader's desktop padding.
  return (
    <>
      {children}
      {!inlinePanel && <div aria-hidden className="w-4 shrink-0 sm:hidden" />}
    </>
  );
}
