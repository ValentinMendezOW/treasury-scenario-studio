import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/app-shell";
import { StudioProvider } from "@/components/studio-provider";

export const metadata: Metadata = {
  title: { default: "Treasury Scenario Studio", template: "%s · Treasury Scenario Studio" },
  description: "From business judgment to auditable scenario outcomes.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>
        <a className="skip-link" href="#main-content">Skip to main content</a>
        <StudioProvider>
          <AppShell>{children}</AppShell>
        </StudioProvider>
      </body>
    </html>
  );
}
