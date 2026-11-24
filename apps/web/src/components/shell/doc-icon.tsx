import { Columns3, FileText, PenTool } from 'lucide-react';
import type { DocumentType } from '@syncspace/shared';
import { cn } from '@/lib/utils';

export function DocIcon({
  type,
  icon,
  className,
}: {
  type: DocumentType;
  icon?: string | null;
  className?: string;
}) {
  if (icon)
    return (
      <span className={cn('inline-flex w-4 justify-center text-[15px] leading-none', className)}>{icon}</span>
    );
  const Icon = type === 'WHITEBOARD' ? PenTool : type === 'BOARD' ? Columns3 : FileText;
  return <Icon className={cn('size-4 text-muted-foreground', className)} />;
}

export const DOC_TYPE_LABEL: Record<DocumentType, string> = {
  PAGE: 'Page',
  WHITEBOARD: 'Whiteboard',
  BOARD: 'Board',
};
