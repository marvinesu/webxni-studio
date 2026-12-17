import {test} from 'node:test';
import assert from 'node:assert/strict';
import {host,projectsFor,aggregate,dates,projectReport} from './summary.mjs';
test('rejects malformed hostnames, query strings, URLs with paths and duplicate project identifiers',()=>{
  assert.equal(host('https://WWW.Business.example/'),'business.example');
  for(const bad of ['https://site.example/account','https://a@b.example','a.test?q=1','https://other.example:443','127.0.0.1','a..example',null])assert.equal(host(bad),null);
  assert.deepEqual(projectsFor({projects:[{projectId:'AB12',hostname:'a.example'},{projectId:'ab12',hostname:'b.example'},
    {projectId:'1111',hostname:'https://abc.example/',name:'sensitive'},{projectId:'1112',hostname:'unknown'}]}),[{project:'1111',domain:'abc.example'}]);
});
test('only exports recognized numeric totals and excludes dimensions, secrets and ambiguous rows',()=>{
  assert.deepEqual(aggregate({results:[{sessions:10,distinctUsers:7,pagesPerSession:1.13,contact:'name',userToken:13}]},'visits'),
    {sessions:10,users:7,pagesPerSession:1.13});
  assert.deepEqual(aggregate([{sessions:1},{sessions:14}],'visits'),{});
  assert.deepEqual(aggregate({sessions:1,totals:{sessions:2},contact:{sessions:2},apiKey:55,users:'7 users'},'visits'),{});
  assert.deepEqual(aggregate({data:[{device:'PC',sessions:8}]},'visits'),{});
  assert.deepEqual(aggregate({overview:{citations:'42',shareOfAuthorityPercentage:112,queryTerms:['example']}},'ai'),{citations:42});
});
test('explicit projects, read-only methods and UTC calendar week, no inferred zeroes',async()=>{
  const period=dates(new Date('2026-01-04T01:00:00.000Z'));
  assert.deepEqual(period,{start:'2025-12-28',end:'2026-01-03'});
  const calls=[];
  const report=await projectReport(async(name,args)=>{calls.push([name,args]);if(name==='get-citation-overview')throw Error();return {sessions:0};},
    {project:'selected',domain:'abc.example'},period,true);
  assert.deepEqual(calls.map(([name,args])=>[name,args.projectId]),[['query-analytics-dashboard','selected'],['get-citation-overview','selected']]);
  assert.ok(calls[0][1].query.includes(period.start));
  assert.equal(calls[1][1].filters.date.end,'2026-01-03T23:59:59.999Z');
  assert.deepEqual(report.visits,{sessions:0});assert.equal(report.citations,'unavailable');assert.deepEqual(report.ai,{});
});
