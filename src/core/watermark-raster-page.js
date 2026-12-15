import { degrees, PDFName, PDFNumber } from 'pdf-lib';
import { visualSize, visualToUser } from './geometry.js';

export function rasterImagePlacement({ view, rotate }) {
  const [x0, y0, x1, y1] = view;
  const box = { x0, y0, x1, y1 };
  const { w: width, h: height } = visualSize(box, rotate);
  const origin = visualToUser(0, height, box, rotate);
  return { ...origin, width, height, rotate: degrees(rotate) };
}

export function appendRasterPage(output, source, rendered, image) {
  const media = source.getMediaBox();
  const crop = source.getCropBox();
  const page = output.addPage();
  page.setMediaBox(media.x, media.y, media.width, media.height);
  page.setCropBox(crop.x, crop.y, crop.width, crop.height);
  page.setRotation(degrees(rendered.rotate));
  if (rendered.userUnit !== 1) page.node.set(PDFName.of('UserUnit'), PDFNumber.of(rendered.userUnit));
  page.drawImage(image, rasterImagePlacement(rendered));
}
