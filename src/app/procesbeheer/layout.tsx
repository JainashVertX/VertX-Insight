import { ProcesbeheerNav } from '@/components/ProcesbeheerNav';

/** Procesbeheer: aparte omgeving naast Modelleren, met eigen subnavigatie. */
export default function ProcesbeheerLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="env-procesbeheer">
      <ProcesbeheerNav />
      {children}
    </div>
  );
}
