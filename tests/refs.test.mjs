// Reference parsing (no browser needed).
import { parseReferences, citations, looksLikeCitation, resolveCitation, expandNumbers } from '../lib/refs.js';

let failures = 0;
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  → ' + detail : '')); if (!ok) failures++; };

// numeric style, with page markers like the PDF reader produces
const numeric = [
  '[p.1]\nAttention models [1] changed translation. Later work [2, 3] and [4-5] extended them. See also [3].',
  '[p.2]\n6 Conclusion We presented a model. References [1] Vaswani, A., Shazeer, N., et al. Attention is all you need. In NeurIPS, 2017. arXiv:1706.03762 [2] Devlin, J., Chang, M. BERT: Pre-training of deep bidirectional transformers. NAACL 2019. https://doi.org/10.18653/v1/N19-1423',
  '[p.3]\n[3] Bahdanau, D., Cho, K., Bengio, Y. Neural machine translation by jointly learning to align and translate. ICLR 2015. [4] Sutskever, I., Vinyals, O., Le, Q. Sequence to sequence learning with neural networks. NeurIPS 2014. [5] Gehring, J. et al. Convolutional sequence to sequence learning. ICML 2017. Appendix A Extra details that must not be parsed as references 2020 2021 2022.'
].join('\n\n');
const p = parseReferences(numeric);
check('numeric: five entries', p.entries.length === 5 && p.style === 'numeric', `${p.entries.length} ${p.style}`);
check('numeric: appendix is cut off', !p.entries[4].text.includes('Appendix'));
check('numeric: arXiv and DOI extracted', p.entries[0].arxiv === '1706.03762' && p.entries[1].doi === '10.18653/v1/N19-1423', `${p.entries[0].arxiv} ${p.entries[1].doi}`);
check('numeric: entry on page 3 knows its page', p.entries[3].page === 3, String(p.entries[3].page));
const c = citations(p);
check('numeric: ranges and lists are expanded', c.get(3).length === 2 && c.get(5).length === 1 && c.get(1).length === 1, [1, 2, 3, 4, 5].map((n) => c.get(n).length).join(','));
check('numeric: citation context has a page', c.get(2)[0].page === 1 && c.get(2)[0].snippet.includes('Later work'));
check('expandNumbers', JSON.stringify(expandNumbers('3, 5-7')) === '[3,5,6,7]');

// author-year style
const ay = [
  '[p.1]\nTransformers (Vaswani et al., 2017) beat recurrent models (Hochreiter and Schmidhuber, 1997). Pretraining helps (Devlin et al., 2019).',
  '[p.2]\nReferences Devlin, J., Chang, M.-W., Lee, K., and Toutanova, K. (2019). BERT: Pre-training of deep bidirectional transformers. In NAACL. Hochreiter, S. and Schmidhuber, J. (1997). Long short-term memory. Neural Computation, 9(8):1735-1780. Vaswani, A., Shazeer, N., Parmar, N. (2017). Attention is all you need. In NeurIPS.'
].join('\n\n');
const q = parseReferences(ay);
check('author-year: three entries', q.entries.length === 3 && q.style === 'author-year', `${q.entries.length} ${q.style}`);
check('author-year: surname and year', q.entries[2].surname === 'Vaswani' && q.entries[2].year === '2017');
const qc = citations(q);
check('author-year: citations matched', qc.get(3).length === 1 && qc.get(2).length === 1 && qc.get(1).length === 1, [1, 2, 3].map((n) => qc.get(n).length).join(','));

// selections
check('looksLikeCitation', looksLikeCitation('[12]') && looksLikeCitation('[3, 5]') && looksLikeCitation('(Vaswani et al., 2017)') && !looksLikeCitation('the model [12] is') && !looksLikeCitation('2017'));
check('resolve numeric selection', resolveCitation('[2, 4]', p.entries).map((e) => e.n).join() === '2,4');
check('resolve author-year selection', resolveCitation('(Vaswani et al., 2017)', q.entries)[0]?.n === 3);
check('no reference list → empty', parseReferences('Just an essay with no bibliography at all.').entries.length === 0);

if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log('all reference checks passed');
