import { defineToolPlugin, rawToolPresentation, type CardPresentation, type ToolCardData } from '../../extension-cards';
import { fileInputPreview } from './tool-input';

export const lsInputPreview = fileInputPreview;

export function lsPresentation(data: Readonly<ToolCardData>): CardPresentation {
  return { ...rawToolPresentation(data), preview: lsInputPreview(data.arguments, data.toolStatus !== undefined) };
}

export default defineToolPlugin('nimrod.ls', ['ls'], lsPresentation);
