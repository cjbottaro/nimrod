import { defineToolPlugin, rawToolPresentation, type CardPresentation, type ToolCardData } from '@nimrod/cards';
import { searchInputPreview } from '@nimrod/cards';

export const findInputPreview = searchInputPreview;

export function findPresentation(data: Readonly<ToolCardData>): CardPresentation {
  return { ...rawToolPresentation(data), preview: findInputPreview(data.arguments, data.toolStatus !== undefined) };
}

export default defineToolPlugin('nimrod.find', ['find'], findPresentation);
