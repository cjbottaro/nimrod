import assert from 'node:assert/strict';
import test from 'node:test';
import { ClaudeTranscript } from '../src/claude/transcript';
test('does not duplicate streamed text when the SDK publishes its completed block', () => {
  const view = new ClaudeTranscript();
  view.receive({type:'stream_event',event:{type:'message_start',message:{id:'m'}}});
  view.receive({type:'stream_event',event:{type:'content_block_start',index:0,content_block:{type:'text',text:''}}});
  view.receive({type:'stream_event',event:{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'Hi'}}});
  view.receive({type:'assistant',message:{id:'m',content:[{type:'text',text:'Hi'}]}});
  view.finish();
  assert.deepEqual(view.rows, [{key:'m',role:'assistant',streaming:false,content:[{type:'text',text:'Hi'}]}]);
});
