import { genericCards, type HarnessCardRenderer } from '../card-renderers';
import { normalizedToolName } from '@nimrod/cards';
import { bash, fileEdit } from './card-plugins';

export const claudeCards: HarnessCardRenderer = data =>
  bash.supports(data) ? bash : fileEdit.tools?.includes(normalizedToolName(data.name)) ? fileEdit : genericCards(data);
