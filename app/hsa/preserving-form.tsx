"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import type { HsaFormState } from "@/lib/hsa-form-state";

export function PreservingHsaForm({
  action,
  children,
  className,
}: {
  action: (previous: HsaFormState, data: FormData) => Promise<HsaFormState>;
  children: ReactNode;
  className?: string;
}) {
  const [result, submit, pending] = useActionState(action, {});
  const form = useRef<HTMLFormElement>(null);
  const error = useRef<HTMLParagraphElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (result.error) {
      const section = form.current?.closest("details");
      if (section) section.open = true;
      error.current?.focus();
      error.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    } else if (result.success) {
      form.current?.reset();
      router.refresh();
    }
  }, [result, router]);
  return (
    <form
      ref={form}
      method="post"
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        // Calling the action manually avoids React's automatic reset on validation errors.
        startTransition(() => submit(data));
      }}
    >
      {result.error && (
        <p
          ref={error}
          role="alert"
          tabIndex={-1}
          className="rounded border border-red-400/40 p-3 text-red-200"
        >
          {result.error}
        </p>
      )}
      <fieldset
        disabled={pending}
        className={`${className || ""} min-w-0 disabled:opacity-60`}
      >
        {children}
      </fieldset>
      {(pending || result.success) && (
        <p role="status" aria-live="polite" className="text-sm text-teal-200">
          {pending ? "A guardar…" : "Intervenção guardada."}
        </p>
      )}
    </form>
  );
}
