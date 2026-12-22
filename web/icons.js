const icons={
 metronome:'M9 3h5l5 18H4L9 3ZM7 16h10M11 16l9-13M15 8l3 2',
 mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8',
 upload:'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6',
 help:'M21.5 12A9.5 9.5 0 1 1 2.5 12a9.5 9.5 0 1 1 19 0M9 9a3 3 0 1 1 5 2.2c-1 .8-2 1.3-2 2.8m0 3v.1',
 power:'M12 2v10M6.5 5a9 9 0 1 0 11 0',listen:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M10 8l6 4-6 4z',
 play:'M6 4l13 8L6 20z',pause:'M8 5v14m8-14v14',
 file:'M5 2h9l5 5v15H5z M14 2v5h5M11 17a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 1 1 3.6 0v-6l4-1',
 folder:'M3 18V4h7l2 3h8v3M3 19l3-9h16l-3 9z',back:'M5 7h12l-3-3m3 3-3 3M19 17H7l3 3m-3-3 3-3',
 note:'M8 18a3 2.5 -15 1 1-6 0 3 2.5 -15 1 1 6 0V6l12-3v12a3 2.5 -15 1 1-6 0 3 2.5 -15 1 1 6 0M8 10l12-3',
 violin:'M17 7l4-4M19 3l2 2M18 9c1 1-.1 3-1.6 3-2.8-.5-3.4.4-3 2.7.2 2.9-4.2 6.6-7.7 4l-.9-.9C2 14.4 5.7 10 8.6 10.3c2.3.4 3.2-.3 2.8-3-.2-1.5 2-2.6 3-1.6zM4 20 16 8M8 13l3 3',
 score:'M2 5h20M2 10h9m7 0h4M2 15h5m11 0h4M2 20h20M15 15a3 2.4 -15 1 1-6 0 3 2.4 -15 1 1 6 0V4l4 3',
 again:'M4 10a8 8 0 1 1 1 7M4 4v6h6',tune:'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M8 4v4m8 2v4m-8 2v4',
 save:'M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-7h9v7',down:'M6 9l6 6 6-6',
 print:'M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6z',midi:'M2 5h20v14H2zM7 5v14m5-14v14m5-14v14M6 5v8h2V5m8 0v8h2V5',undo:'M9 4 3 10l6 6m-6-6h11a6 6 0 0 1 0 12'
}
export function icon(name){return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[name]+'"/></svg>'}
