"use client";

import { useFormStatus } from "react-dom";

/** Botão que avisa enquanto a ação roda (os agentes podem levar alguns minutos). */
export function SubmitButton({ children, pending, className }: { children: React.ReactNode; pending: string; className?: string }) {
  const status = useFormStatus();
  return (
    <button type="submit" disabled={status.pending} className={className}>
      {status.pending ? pending : children}
    </button>
  );
}
