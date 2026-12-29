import { AboveComposer, feature } from '@vibeness/sdk/window';
import './desk-cat.css';

export default feature((v) => {
  v.add(AboveComposer, ({ chat }) => {
    const works = chat?.status === 'working';
    return (
      <div className="desk-cat" data-works={works} role="img" aria-label={works ? 'A cat, typing' : 'A cat, asleep'}>
        <svg viewBox="0 0 120 64" width="120" height="64">
          <path className="desk-cat-tail" d="M28 54C8 56 6 38 16 34" />
          <path className="desk-cat-body" d="M24 60C22 40 38 32 56 34S86 46 84 60Z" />
          <g className="desk-cat-head">
            <path className="desk-cat-body" d="M46 24 48 8 58 16H70L80 8 82 24C84 38 76 44 64 44S44 38 46 24Z" />
            <g className="desk-cat-open"><circle cx="57" cy="27" r="2.6" /><circle cx="71" cy="27" r="2.6" /></g>
            <path className="desk-cat-shut" d="M53 27q4 4 8 0M67 27q4 4 8 0" />
            <path className="desk-cat-nose" d="M62.500 32h3l-1.500 2z" />
          </g>
          <g className="desk-cat-laptop"><path d="M84 58 92 36H114L106 58Z" /><path d="M66 60H108" /></g>
          <ellipse className="desk-cat-paw" cx="72" cy="56" rx="6" ry="4" />
          <ellipse className="desk-cat-paw" cx="82" cy="56" rx="6" ry="4" />
        </svg>
        <span className="desk-cat-z" aria-hidden="true">z<i>z</i><b>z</b></span>
      </div>
    );
  }, { name: 'cat' });
});
