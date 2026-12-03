import Link from "next/link";
import { AppShell } from "@/app/components/app-shell";
import { requireHsa } from "@/lib/hsa-auth";
import { inputClass, buttonClass } from "@/app/components/ui";
import type { ReactNode } from "react";
export const secondary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-zinc-700 px-3 text-sm hover:border-teal-300";
export async function HsaShell({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) {
  await requireHsa();
  return (
    <AppShell activeHref="/hsa">
      <div className="space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <nav aria-label="HSA" className="flex flex-wrap gap-2">
            {[
              ["/hsa", "Prazos"],
              ["/hsa/documentos", "Documentos"],
              ["/hsa/dados", "Dados ambientais"],
              ["/hsa/gases", "Gases fluorados"],
            ].map(([href, name]) => (
              <Link className={secondary} key={href} href={href}>
                {name}
              </Link>
            ))}
          </nav>
        </header>
        {children}
      </div>
    </AppShell>
  );
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="grid min-w-0 content-start gap-1.5 text-sm">
      <span className="text-zinc-400">{label}</span>
      {children}
    </label>
  );
}
export function Input({
  label,
  name,
  value,
  type = "text",
  required = false,
  step,
}: {
  label: string;
  name: string;
  value?: string | number;
  type?: string;
  required?: boolean;
  step?: string;
}) {
  return (
    <Field label={label}>
      <input
        className={inputClass}
        name={name}
        defaultValue={value}
        type={type}
        required={required}
        step={step}
        min={type === "number" ? 0 : undefined}
      />
    </Field>
  );
}
export function Check({
  label,
  name,
  checked = false,
}: {
  label: string;
  name: string;
  checked?: boolean;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3 text-sm">
      <input
        className="size-5 accent-teal-300"
        type="checkbox"
        name={name}
        defaultChecked={checked}
      />
      {label}
    </label>
  );
}
export function Submit({ children }: { children: ReactNode }) {
  return (
    <button className={buttonClass} type="submit">
      {children}
    </button>
  );
}
export function Feedback({ error, saved }: { error?: string; saved?: string }) {
  return (
    <>
      {error && (
        <p
          role="alert"
          className="rounded border border-red-400/40 p-3 text-red-200"
        >
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-teal-200">
          Registo guardado.
        </p>
      )}
    </>
  );
}
