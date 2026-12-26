import { AttachmentBlockComponent } from './attachment-block';
import { AttachmentEdgelessBlockComponent } from './attachment-edgeless-block';
import { AttachmentModelEmbed } from './components/model-embed';

export function effects() {
  customElements.define(
    'notesgraph-attachment-model-embed',
    AttachmentModelEmbed
  );
  customElements.define(
    'notesgraph-edgeless-attachment',
    AttachmentEdgelessBlockComponent
  );
  customElements.define('notesgraph-attachment', AttachmentBlockComponent);
}
