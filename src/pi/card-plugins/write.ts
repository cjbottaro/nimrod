import { defineToolPlugin, argumentRecord, rawToolPresentation, type CardPresentation, type ToolCardData } from '../../extension-cards';
import { fileInputPreview } from './tool-input';

export const writeInputPreview = fileInputPreview;

export function writePresentation(data: Readonly<ToolCardData>): CardPresentation {
  const value = rawToolPresentation(data);
  const args = argumentRecord(data.arguments);
  const content = args?.content;
  return { ...value, preview: writeInputPreview(args ?? data.arguments, data.toolStatus !== undefined),
    sections: typeof content === 'string'
      ? [{ key: 'requested-content', label: 'Requested content', text: content }, ...value.sections]
      : value.sections };
}

export default defineToolPlugin('nimrod.write', ['write'], writePresentation);
