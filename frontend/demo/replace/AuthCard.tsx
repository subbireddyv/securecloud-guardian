import type { ComponentProps } from "react";

import { AuthCard as RealAuthCard } from "../../src/components/AuthCard";
import { DemoNote } from "../DemoNote";

export function AuthCard({ children, ...props }: ComponentProps<typeof RealAuthCard>) {
  return (
    <RealAuthCard {...props}>
      {children}
      <DemoNote />
    </RealAuthCard>
  );
}
