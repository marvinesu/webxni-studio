// Keep the editor input verbatim. Send only plain text to page adapters.
// No HTML, URL expansion or automatic requests for remote resources.
export function articleSections(body: string) {
  const plain = (line: string) => line.replace(/\*\*([^*\n]+)\*\*/g, '$1').trim();
  return body.replace(/\r\n?/g, '\n').trim().split(/\n(?=## )/).map((part, i) => {
    const lines = part.split('\n');
    const heading = lines[0].startsWith('## ') ? plain(lines.shift()!.slice(3)) : 'Overview';
    const paragraphs: string[] = [];
    let paragraph: string[] = [];
    function end() {
      if (paragraph.length) paragraphs.push(paragraph.join('\n'));
      paragraph = [];
    }
    for (const line of lines) {
      const text = plain(line);
      if (!text || /^[-*] +\S/.test(text)) {
        end();
        if (text) paragraphs.push('• ' + text.slice(1).trim());
      } else paragraph.push(text);
    }
    end();
    return { id: 'article-' + i, type: 'text' as const, heading, body: paragraphs.join('\n\n') };
  });
}

// Saved research may include HTTP. A page needs public HTTPS sources.
export function researchUrl(value: string, page = false) {
  if (value.length > 1000 || /[\s\\\u0000-\u001f\u007f]/.test(value) || !/^https?:\/\/[^/]/i.test(value)) return false;
  try {
    const url = new URL(value);
    return (!page || url.protocol === 'https:') && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}

export type TopicPage = {
  path:string;
  title:string;
  postIds:number[];
  repeatedText:boolean;
};
export type TopicIndex = {
  domain:string;
  scanDate:string|null;
  wordpressDate:string|null;
  pages:TopicPage[];
};

const commonWords = new Set(('about after and are before can for from has have how into its near that the their them then there '+
  'these they this those through what when where which who why will with you your los las con del una uno unos unas '+
  'como para por sus que hay sobre desde cuando donde').split(' '));

function terms(text:string) {
  return [...new Set((text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(token=>token.length>=3 && !commonWords.has(token)))];
}

// Lexical overlap is a review prompt. It cannot establish duplicate content,
// indexing, rankings, search intent or how a search engine treats the page.
export function relatedPages(index:TopicIndex, title:string, keyword:string, slug:string) {
  const words=terms(title+' '+keyword);
  const normalized=title.trim().toLowerCase();
  const matches=index.pages.map(page=>{
    const known=new Set(terms(page.title+' '+page.path));
    const shared=words.filter(w=>known.has(w));
    const sameName=!!normalized && page.title.trim().toLowerCase()===normalized;
    const samePath=!!slug && (page.path==='/blog/'+slug+'/' || page.path==='/'+slug+'/');
    return {...page,shared,sameName,samePath};
  }).filter(page=>page.samePath || page.sameName || page.shared.length>=2);
  return matches.sort((a,b)=>Number(b.samePath)-Number(a.samePath) || Number(b.sameName)-Number(a.sameName) ||
    b.shared.length-a.shared.length || b.postIds.length-a.postIds.length || a.path.localeCompare(b.path));
}
