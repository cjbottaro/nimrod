import { defineToolPlugin, rawToolPresentation, type CardPresentation, type ToolCardData } from '../../extension-cards';
import { searchInputPreview } from './tool-input';

export const findInputPreview = searchInputPreview;

export function findPresentation(data: Readonly<ToolCardData>): CardPresentation {
  return { ...rawToolPresentation(data), preview: findInputPreview(data.arguments, data.toolStatus !== undefined) };
}

export default defineToolPlugin('nimrod.find', ['find'], findPresentation);
