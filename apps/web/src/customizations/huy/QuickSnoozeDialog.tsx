import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { resolveSnoozeDuration } from "@t3tools/client-runtime/state/thread-settled";
import { T, useGT } from "gt-react";
import { Settings2Icon } from "lucide-react";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";

export function QuickSnoozeDialog({
  onFinish,
}: {
  readonly onFinish: (choice: { readonly snoozedUntil: string } | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [amount, setAmount] = useState("");
  const [invalid, setInvalid] = useState(false);
  const navigate = useNavigate();
  const gt = useGT();
  const locale = useFormattingLocale();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onFinish(null);
      }}
    >
      <DialogPopup className="sm:max-w-sm" initialFocus={input}>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            const snoozedUntil = resolveSnoozeDuration(amount, new Date());
            if (snoozedUntil === null) setInvalid(true);
            else onFinish({ snoozedUntil });
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Snooze thread</T>
            </DialogTitle>
            <DialogDescription>
              <code>30s · 15m · 24h · 2d · 15 = 15m</code>
              <br />
              <kbd>Enter</kbd> → <T context="verb">Snooze</T> · <kbd>Escape</kbd> → <T>Cancel</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <Label className="flex flex-col items-stretch">
                <T>Duration</T>
                <Input
                  nativeInput
                  ref={input}
                  autoFocus
                  required
                  value={amount}
                  placeholder={new Intl.ListFormat(locale, { type: "disjunction" }).format([
                    "30s",
                    "15m",
                    "24h",
                    "2d",
                    "15",
                  ])}
                  onChange={(event) => {
                    setAmount(event.target.value);
                    setInvalid(false);
                  }}
                />
              </Label>
              {invalid && (
                <p role="alert" className="text-destructive">
                  {gt("Enter a positive duration.")}
                </p>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost-muted"
              className="sm:mr-auto"
              onClick={() => {
                onFinish(null);
                void navigate({ to: "/settings/threads", hash: "snooze-options" });
              }}
            >
              <Settings2Icon />
              <T>Edit snooze options</T>
            </Button>
            <Button type="button" variant="outline" onClick={() => onFinish(null)}>
              <T>Cancel</T>
            </Button>
            <Button type="submit">
              <T context="verb">Snooze</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
