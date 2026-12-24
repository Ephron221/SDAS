import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import * as XLS from '@e965/xlsx';
import { classify, parseTime, safeCell, kigaliDate, defaults } from '../src/rules.js';
import { inspect, suggested, parseRows } from '../src/imports.js';
test('inclusive shift boundaries and outside windows',()=>{
  for(const t of ['06:00:00','09:30:00'])assert.equal(classify(t),'MORNING');
  for(const t of ['16:30:00','17:30:00'])assert.equal(classify(t),'EVENING');
  for(const t of ['05:59:59','09:30:01','16:29:00','17:30:01'])assert.equal(classify(t),null);
});
test('time normalization and invalid values',()=>{
  assert.equal(parseTime(0.3125),'07:30:00');assert.equal(parseTime('7:05 PM'),'19:05:00');
  assert.equal(parseTime('2026-12-21 08:20:30'),'08:20:30');
  for(const x of ['',null,'25:10','08:61','13:00 PM','garbage'])assert.equal(parseTime(x),null);
  assert.equal(kigaliDate(new Date('2026-12-21T23:00:00Z')),'2026-12-22');
});
test('spreadsheet formula protection',()=>{assert.equal(safeCell(' =SUM(A1)'),"' =SUM(A1)");assert.equal(safeCell('Alice'),'Alice')});
test('workbook mapping, blank, duplicate and exception handling',async()=>{
  const book=new ExcelJS.Workbook(),s=book.addWorksheet('Attendance');
  s.addRow(['Employee ID','Name','Department','21']);
  s.addRow(['A1','Alice','Farm','06:00']);s.addRow(['A2','Bob','Farm','']);
  s.addRow(['A3','Carol','Farm','09:31']);s.addRow(['A4','Dan','Farm','bad']);
  s.addRow(['A5','Eve','Farm','17:30']);s.addRow(['A6','Fay','Farm','07:00']);s.addRow(['A6','Fay','Farm','07:01']);
  s.addRow(['A7','George','Farm','08:00']);s.addRow(['A7','George','Farm','08:00']);
  s.addRow(['A8','Helen','Farm','07:00']);s.addRow(['A8','Helen','Farm','17:00']);
  const data=Buffer.from(await book.xlsx.writeBuffer());
  const [sheet]=await inspect(data,'xlsx'),map=suggested(sheet.headers);
  assert.deepEqual(map,{code:0,name:1,department:2,arrival:3});
  const rows=await parseRows(data,'xlsx',sheet.name,sheet.header,map,defaults);
  assert.deepEqual(rows.map(r=>r.status),['ELIGIBLE','BLANK','OUTSIDE','INVALID','ELIGIBLE','CONFLICT','CONFLICT','ELIGIBLE','DUPLICATE','ELIGIBLE','ELIGIBLE']);
  assert.equal(rows[4].shift,2);
  await assert.rejects(()=>inspect(Buffer.from('not a zip'),'xlsx'));
});
test('legacy XLS upload detection and row parsing',async()=>{
  const book=XLS.utils.book_new();
  XLS.utils.book_append_sheet(book,XLS.utils.aoa_to_sheet([
    ['Employee ID','Name','Department','21'],
    ['A1','Alice','Farm','06:00'],
    ['A2','Bob','Farm',''],
    ['A3','Carol','Farm','17:30']
  ]),'Attendance');
  const data=XLS.write(book,{type:'buffer',bookType:'biff8'}) as Buffer;
  const [sheet]=await inspect(data,'xls'),mapping=suggested(sheet.headers);
  const result=await parseRows(data,'xls',sheet.name,sheet.header,mapping,defaults);
  assert.deepEqual(result.map(r=>r.status),['ELIGIBLE','BLANK','ELIGIBLE']);
  assert.equal(result[2].shift,2);
});
test('multiple arrival punches use the first punch inside the shift window',async()=>{
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Attendance');
  sheet.addRow(['Employee ID','Name','21']);sheet.addRow(['A1','Alice','08:01\n08:01']);sheet.addRow(['A2','Bob','08:01\n08:02']);
  const data=Buffer.from(await book.xlsx.writeBuffer()),[meta]=await inspect(data,'xlsx');
  const result=await parseRows(data,'xlsx',meta.name,meta.header,{code:0,name:1,department:-1,arrival:2},defaults);
  assert.deepEqual(result.map(r=>r.status),['ELIGIBLE','ELIGIBLE']);
  assert.deepEqual(result.map(r=>r.time),['08:01:00','08:01:00']);
});
test('rows without employee IDs remain matchable by exact name in import review',async()=>{
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Attendance');
  sheet.addRow(['Name','Arrival Time']);sheet.addRow(['Alice','08:15']);sheet.addRow(['Bob','17:00']);
  const data=Buffer.from(await book.xlsx.writeBuffer()),[meta]=await inspect(data,'xlsx');
  const rows=await parseRows(data,'xlsx',meta.name,meta.header,{code:-1,name:0,department:-1,arrival:1},defaults);
  assert.deepEqual(rows.map(r=>r.status),['NO_ID','NO_ID']);
  assert.equal(rows[0].shift,1);assert.equal(rows[1].shift,2);
});
