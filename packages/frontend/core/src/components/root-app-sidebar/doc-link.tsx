import { MenuLinkItem } from '@notesgraph/core/modules/app-sidebar/views';
import { DocDisplayMetaService } from '@notesgraph/core/modules/doc-display-meta';
import { DocsService } from '@notesgraph/core/modules/doc';
import { GlobalContextService } from '@notesgraph/core/modules/global-context';
import { useLiveData, useService } from '@notesgraph/infra';

/** A page the user put in a sidebar section; hidden while it is in the trash. */
export const SidebarDocLink = ({ docId }: { docId: string }) => {
  const docDisplayMetaService = useService(DocDisplayMetaService);
  const docRecord = useLiveData(useService(DocsService).list.doc$(docId));
  const inTrash = useLiveData(docRecord?.trash$);
  const active =
    useLiveData(useService(GlobalContextService).globalContext.docId.$) ===
    docId;
  const Icon = useLiveData(docDisplayMetaService.icon$(docId));
  const title = useLiveData(docDisplayMetaService.title$(docId));

  if (!docRecord || inTrash) return null;

  return (
    <MenuLinkItem
      icon={<Icon />}
      active={active}
      to={`/${docId}`}
      data-testid="sidebar-doc-link"
    >
      {title}
    </MenuLinkItem>
  );
};
