// แก้ปัญหา Google Translate ชนกับ React ("Failed to execute 'removeChild'/'insertBefore' on 'Node'")
// เมื่อ Google Translate ห่อ/แทนที่ text node แล้ว React พยายามแก้ DOM node ที่ถูกย้ายไปแล้ว จะ throw จนแอปพัง
// patch นี้ทำให้ removeChild/insertBefore ไม่ throw เมื่อ node ไม่ได้อยู่ใต้ parent ที่คาดไว้ (คืนค่าเฉยๆ)
// อ้างอิง: workaround มาตรฐานของชุมชน React
if (typeof Node === 'function' && Node.prototype) {
  const originalRemoveChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) {
      if (typeof console !== 'undefined') console.warn('[translatePatch] skip removeChild — node is not under this parent');
      return child;
    }
    return originalRemoveChild.call(this, child) as T;
  };

  const originalInsertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(this: Node, newNode: T, referenceNode: Node | null): T {
    if (referenceNode && referenceNode.parentNode !== this) {
      if (typeof console !== 'undefined') console.warn('[translatePatch] skip insertBefore — reference node is not under this parent');
      return newNode;
    }
    return originalInsertBefore.call(this, newNode, referenceNode) as T;
  };
}
