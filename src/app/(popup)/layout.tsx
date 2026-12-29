// src/app/(popup)/layout.tsx
//
// Metadata only — the root layout already strips header/footer for /scope-picker
// via the x-pathname header set by middleware. A nested html/body here would
// cause a hydration mismatch and a blank popup.

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Choose your scope — Phyziks',
};

export default function ScopePickerLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
