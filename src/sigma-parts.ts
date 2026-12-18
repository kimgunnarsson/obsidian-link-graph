/**
 * What is used of sigma, and no more: the bundler keeps the whole of a module
 * that is asked for with require, and sigma is, so that nothing runs at load.
 */
export { default as Sigma } from 'sigma';
export { extremityArrow, layerFill, pathLine, sdfCircle } from 'sigma/rendering';
