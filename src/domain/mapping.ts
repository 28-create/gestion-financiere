import {sourceDate,sourceMicros,convertMicros} from './importing.ts';
import type {ImportRow} from './workbook.ts';
export type RawSheet={name:string;rows:{number:number;cells:string[];errors:number[]}[]};
export type Mapping={date:number;title:number;amount:number;kind:number;category:number;paymentMethod:number;note:number;currency:number;rate:number};
export const blankMapping:Mapping={date:-1,title:-1,amount:-1,kind:-1,category:-1,paymentMethod:-1,note:-1,currency:-1,rate:-1};
const clean=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[()₪€$£[\]'’]/g,' ').replace(/\s+/g,' ').trim().toLowerCase();
const headerAliases:Record<keyof Mapping,string[]>={
 date:['date','date operation','date d operation','date valeur','occurredon','transaction date','posting date','תאריך','תאריך עסקה','תאריך ערך'],
 title:['titre','description','title','libelle','libelle operation','intitule','label','merchant','payee','details','תיאור','שם בית עסק','שם בית העסק','פרטים'],
 amount:['montant','montant ils','montant ttc','amount','sum','total','somme','valeur','סכום','סכום חיוב','סכום עסקה'],
 kind:['type','kind','sens','nature','סוג'],
 category:['categorie','categories','category','poste','קטגוריה','סיווג'],
 paymentMethod:['source','paiement','moyen de paiement','mode de paiement','mode de reglement','reglement','payment','paymentmethod','payment method','compte','account','אמצעי תשלום','אופן תשלום'],
 note:['note','notes','commentaire','commentaires','remarque','memo','הערה','הערות'],
 currency:['devise','monnaie','currency','מטבע'],
 rate:['taux','taux de change','rate','exchange rate','שער','שער חליפין'],
};
function matchHeader(header:string,key:keyof Mapping):boolean{
 const c=clean(header);if(!c)return false;
 if(headerAliases[key].includes(c))return true;
 return headerAliases[key].some(alias=>alias.length>=4&&(c.startsWith(alias+' ')||c.endsWith(' '+alias)));
}
export function suggestMapping(headers:string[]):Mapping{
 const m={...blankMapping};const used=new Set<number>();
 for(const key of Object.keys(m) as (keyof Mapping)[]){
  let idx=headers.findIndex((h,i)=>!used.has(i)&&headerAliases[key].includes(clean(h)));
  if(idx<0)idx=headers.findIndex((h,i)=>!used.has(i)&&matchHeader(h,key));
  m[key]=idx;if(idx>=0)used.add(idx);
 }
 return m;
}
export function detectHeaderRow(sheet:RawSheet):number{
 const candidates=sheet.rows.filter(r=>r.cells.some(c=>c.trim())).slice(0,25);
 if(!candidates.length)return 1;
 let bestNumber=candidates[0].number,bestScore=-1;
 for(const row of candidates){
  const m=suggestMapping(row.cells);
  let score=0;
  if(m.date>=0)score+=4;
  if(m.title>=0)score+=4;
  if(m.amount>=0)score+=4;
  if(m.category>=0)score+=2;
  if(m.paymentMethod>=0)score+=2;
  if(m.kind>=0)score+=1;
  if(m.note>=0)score+=1;
  if(score>bestScore){bestScore=score;bestNumber=row.number;}
 }
 return bestNumber;
}
export function detectBestSheetIndex(sheets:RawSheet[]):number{
 if(sheets.length<=1)return 0;
 let bestIdx=0,bestScore=-1;
 for(let i=0;i<sheets.length;i++){
  const s=sheets[i],headerNum=detectHeaderRow(s);
  const headerCells=s.rows.find(r=>r.number===headerNum)?.cells??[];
  const m=suggestMapping(headerCells);
  const dataRows=s.rows.filter(r=>r.number>headerNum&&r.cells.some(c=>c.trim())).length;
  let score=(m.date>=0?4:0)+(m.title>=0?4:0)+(m.amount>=0?4:0)+(m.category>=0?2:0)+(m.paymentMethod>=0?1:0)+(dataRows>0?2:0);
  if(score>bestScore){bestScore=score;bestIdx=i;}
 }
 return bestIdx;
}
export function sampleColumnValue(sheet:RawSheet|undefined,colIndex:number,afterRow:number):string{
 if(!sheet||colIndex<0)return '';
 for(const row of sheet.rows){
  if(row.number<=afterRow)continue;
  const v=(row.cells[colIndex]??'').trim();
  if(v)return v.length>28?v.slice(0,27)+'…':v;
 }
 return '';
}
export function formatImportIssue(raw:string,language:'fr'|'en'|'he'='fr'):string{
 const tr=(fr:string,en:string,he:string)=>language==='fr'?fr:language==='he'?he:en;
 if(raw==='mapping')return tr('Associez au moins les colonnes Date, Titre et Montant.','Map at least the Date, Title and Amount columns.','יש לשייך לפחות את עמודות התאריך, התיאור והסכום.');
 const match=/^(.+?) · (\d+): (?:Error:\s*)?(.+)$/.exec(raw);
 if(!match)return raw;
 const [,sheet,line,code]=match;
 const reasons:Record<string,string>={
  cell:tr('cellule Excel en erreur (#REF!, #VALUE!, …)','Excel cell error (#REF!, #VALUE!, …)','שגיאת תא ב-Excel'),
  title:tr('titre ou description manquant','missing title or description','תיאור חסר'),
  kind:tr('type non reconnu (attendu : Revenu ou Dépense)','unrecognized type (expected Income or Expense)','סוג לא מזוהה (הכנסה או הוצאה)'),
  date:tr('date invalide ou format non reconnu','invalid or unrecognized date','תאריך לא תקין'),
  amount:tr('montant invalide','invalid amount','סכום לא תקין'),
  precision:tr('trop de décimales (max 6)','too many decimals (max 6)','יותר מדי ספרות אחרי הנקודה'),
  currency:tr('code devise invalide (ex. ILS, EUR, USD)','invalid currency code (e.g. ILS, EUR, USD)','קוד מטבע לא תקין'),
  rate:tr('taux de change manquant ou invalide','missing or invalid exchange rate','שער חליפין חסר או לא תקין'),
 };
 const reason=reasons[code.trim()]??code.trim();
 return tr(`${sheet}, ligne ${line} : ${reason}`,`${sheet}, row ${line}: ${reason}`,`${sheet}, שורה ${line}: ${reason}`);
}
export function mapRows(sheet:RawSheet,m:Mapping,options:{first:number;last:number;kind:'income'|'expense';dateFormat:'auto'|'iso'|'dmy'|'mdy'|'excel';decimal:'auto'|'.'|',';currency:string;rate:string;fingerprint:string;since1904?:boolean}){
 const rows:ImportRow[]=[],issues:string[]=[];
 if([m.date,m.title,m.amount].some(n=>n<0))return {rows,issues:['mapping']};
 for(const row of sheet.rows){if(row.number<options.first||row.number>options.last||!row.cells.some(s=>s.trim()))continue;
  try{if(row.errors.length)throw Error('cell');const get=(key:keyof Mapping)=>row.cells[m[key]]??'';const title=get('title');if(!title.trim())throw Error('title');
   const rawKind=clean(get('kind')),kind=!rawKind?options.kind:['income','revenu','revenus','הכנסה','הכנסות'].includes(rawKind)?'income':['expense','depense','depenses','הוצאה','הוצאות'].includes(rawKind)?'expense':null;if(!kind)throw Error('kind');
   const occurredOn=sourceDate(get('date'),options.dateFormat,options.since1904),original=sourceMicros(get('amount'),options.decimal),currency=(get('currency')||options.currency).trim().toUpperCase();if(!/^[A-Z]{3}$/.test(currency))throw Error('currency');
   const rate=currency==='ILS'?1000000n:sourceMicros(get('rate')||options.rate,options.decimal);if(rate<=0n)throw Error('rate');const amount=convertMicros(original,rate);
   rows.push({title,kind,occurredOn,amountMicros:amount.toString(),category:get('category')||null,paymentMethod:get('paymentMethod')||null,note:get('note')||null,sourceKey:`${options.fingerprint}:${sheet.name}:manual:${row.number}`,sourceSheet:sheet.name,sourceTable:'manual',sourceRow:row.number,...(currency==='ILS'?{}:{currency,originalMicros:original.toString(),rateMicros:rate.toString(),rateDate:occurredOn})});
  }catch(e){issues.push(`${sheet.name} · ${row.number}: ${String(e)}`);}
 }return {rows,issues};
}
