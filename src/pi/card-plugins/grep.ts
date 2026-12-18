import { defineToolPlugin, rawToolPresentation, type CardPresentation, type ToolCardData } from '../../extension-cards';
import { searchInputPreview } from './tool-input';

export const grepInputPreview = searchInputPreview;

export function grepPresentation(data: Readonly<ToolCardData>): CardPresentation {
  return { ...rawToolPresentation(data), preview: grepInputPreview(data.arguments, data.toolStatus !== undefined) };
}

export default defineToolPlugin('nimrod.grep', ['grep'], grepPresentation);
