import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {verifiedInboxes} from '../scripts/production-inboxes.mjs';

const dummy={id:'880eca46-ee8b-4b39-a7d1-75a2cd8cbda7',name:'imaginary-inbox'};
test('deploy refuses missing, malformed, empty, extra and unverified bindings without printing them',()=>{
  for(const value of [undefined,'',null,'invalid','{}','[]',...[dummy,[dummy],[dummy,dummy],[{...dummy,secret:'private'}],
    [{...dummy,name:'another inbox'}]].map(value=>JSON.stringify(value))]){
    assert.throws(()=>verifiedInboxes(value),error=>{
      assert.match(error.message,/Production deploy blocked/);
      assert.doesNotMatch(error.message,/imaginary|private"|880eca|another inbox/);
      return true;
    });
  }
});
