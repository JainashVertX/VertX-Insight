'use client';

import { useParams } from 'next/navigation';
import { PortalScreen } from '@/components/PortalScreen';

export default function PortalSubPage() {
  const { pageId } = useParams<{ pageId: string }>();
  return <PortalScreen pageId={pageId} />;
}
