const link = document.querySelector(".to-top");
if (link) {
  const update = () => link.classList.toggle("away", scrollY < innerHeight);
  addEventListener("scroll", update, { passive: true });
  update();
}
