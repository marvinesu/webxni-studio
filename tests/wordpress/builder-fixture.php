<?php
// Execute only with WP CLI on the isolated WordPress test host.
if (!defined('WP_CLI') || !WP_CLI || home_url('/')!=='https://wp-qa.example.org/' || !defined('ELEMENTOR_VERSION')
    || !defined('WP_HTTP_BLOCK_EXTERNAL') || !WP_HTTP_BLOCK_EXTERNAL) exit(1);
$code = strtolower(wp_generate_password(10,false));
function studio_sample_image(string $code): array {
    $bytes = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=');
    $file = wp_upload_bits($code.'.png',null,$bytes);
    if (!empty($file['error'])) throw new RuntimeException('Image fixture failed');
    $id = wp_insert_attachment(['post_mime_type'=>'image/png','post_title'=>$code,'post_status'=>'inherit'],$file['file']);
    update_post_meta($id,'_wp_attachment_image_alt','Test image '.$code);
    require_once ABSPATH.'wp-admin/includes/image.php';
    wp_update_attachment_metadata($id,wp_generate_attachment_metadata($id,$file['file']));
    return ['id'=>$id,'url'=>wp_get_attachment_url($id),'alt'=>get_post_meta($id,'_wp_attachment_image_alt',true),'source'=>'library'];
}
$pic=studio_sample_image('first-'.$code);
$second=studio_sample_image('second-'.$code);
$element=static fn($id,$type,$settings)=>['id'=>$id,'elType'=>'widget','widgetType'=>$type,'settings'=>$settings,'elements'=>[]];
$dynamic=json_decode(wp_json_encode($element('5aa1234','heading',['title'=>'Existing dynamic binding','__dynamic__'=>['title'=>'[dynamic]']])));
if (\WebXNI\Builder\widget_field($dynamic)!==null) throw new RuntimeException('Unsupported binding exposed');
$tree=[['id'=>'aa113bf','elType'=>'container','settings'=>['content_width'=>'boxed'],'elements'=>[
    $element('aa122bb','heading',['title'=>'Existing service','header_size'=>'h2','title_color'=>'#317050']),
    $element('d1a9ab3','text-editor',['editor'=>'<p>Original introduction.</p>']),
    $element('ffa711a','button',['text'=>'Our work','link'=>['url'=>'/projects/','is_external'=>'','nofollow'=>'']]),
    $element('ca23df6','image',['image'=>$pic,'image_size'=>'full']),
    $element('321a32c','button',['text'=>'Call us','link'=>['url'=>'tel:+12065550142']]),
    $element('ab33aad','text-editor',['editor'=>'<p>Retain <strong>rich text</strong> and formatting.</p>']),
]]];
$page=wp_insert_post(['post_type'=>'page','post_title'=>'Sample project '.$code,'post_status'=>'publish',
    'post_content'=>'<p>Previously generated summary.</p>','post_name'=>'studio-'.$code]);
update_post_meta($page,'_elementor_edit_mode','builder');
update_post_meta($page,'_elementor_template_type','wp-page');
update_post_meta($page,'_elementor_version',ELEMENTOR_VERSION);
update_post_meta($page,'_wp_page_template','elementor_canvas');
update_post_meta($page,'_elementor_data',wp_slash(wp_json_encode($tree)));
echo wp_json_encode(['version'=>ELEMENTOR_VERSION,'page'=>$page,'path'=>wp_parse_url(get_permalink($page),PHP_URL_PATH),
    'first'=>$pic['id'],'second'=>$second['id'],'dataHash'=>hash('sha256',get_post_meta($page,'_elementor_data',true))]);
