import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

export async function pickRoomImages(source: 'library'|'files', limit: number): Promise<string[]> {
  if (source === 'files') {
    const result = await DocumentPicker.getDocumentAsync({type:'image/*',multiple:true,copyToCacheDirectory:true});
    if (result.canceled) return [];
    if (result.assets.length > limit) throw new Error(`Chỉ được thêm tối đa ${limit} ảnh nữa.`);
    if (result.assets.some(a => (a.size ?? 0) > 20 * 1024 * 1024)) throw new Error('Ảnh gốc tối đa 20 MB.');
    return result.assets.map(a=>a.uri);
  }
  const result = await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsMultipleSelection:true,selectionLimit:limit,quality:0.8});
  if (result.canceled) return [];
  if (result.assets.length > limit) throw new Error(`Chỉ được thêm tối đa ${limit} ảnh nữa.`);
  if (result.assets.some(a=>(a.fileSize ?? 0)>20*1024*1024)) throw new Error('Ảnh gốc tối đa 20 MB.');
  return result.assets.map(a=>a.uri);
}
export async function prepareRoomImage(uri:string) {
  const context = ImageManipulator.manipulate(uri);
  const image = await context.renderAsync();
  const resized = ImageManipulator.manipulate(image);
  if (image.width > 1920 || image.height > 1920) {
    resized.resize(image.width >= image.height ? {width:1920} : {height:1920});
  }
  const result = await resized.renderAsync();
  try {
    const saved = await result.saveAsync({format:SaveFormat.JPEG,compress:0.82,base64:true});
    if (!saved.base64 || saved.base64.length > 7_000_000) throw new Error('Ảnh quá lớn. Vui lòng chọn ảnh nhỏ hơn.');
    return saved;
  } finally { result.release(); resized.release(); image.release(); context.release(); }
}
export async function keepDemoImage(uri:string, base64:string) {
  if (Platform.OS === 'web') return 'data:image/jpeg;base64,'+base64;
  const directory = new Directory(Paths.document, 'room-images');
  directory.create({idempotent:true,intermediates:true});
  const file = new File(directory, `${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
  new File(uri).copy(file);
  return file.uri;
}
