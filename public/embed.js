// In the frame on another website: tells it how much room the comments need. Nothing else leaves this page.
const tell = () => parent.postMessage({ denofyHeight: Math.ceil(document.querySelector("main").getBoundingClientRect().bottom + scrollY) + 4 }, "*");
if (parent !== window) new ResizeObserver(tell).observe(document.querySelector("main"));
