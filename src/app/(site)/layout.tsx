import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { JsonLd } from "@/components/json-ld";
import { LabShell } from "@/components/lab/lab-shell";
import { LAB_BOOT } from "@/components/lab/stations";
import { siteGraph } from "@/lib/schema";
import "../lab.css";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      {/* Chooses lab or plain view before first paint (no flash of the plain page). */}
      <script dangerouslySetInnerHTML={{ __html: LAB_BOOT }} />
      <JsonLd data={siteGraph()} />
      <LabShell header={<SiteHeader />} footer={<SiteFooter />}>
        {children}
      </LabShell>
    </div>
  );
}
