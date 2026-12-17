<?php
namespace WebXNI\Builder;
defined('ABSPATH') || exit;

const COPY_KEYS = ['_elementor_edit_mode','_elementor_template_type','_elementor_version','_elementor_page_settings',
    '_elementor_pro_version','_wp_page_template','_thumbnail_id'];

function snapshot(int $id,string $status): ?array {
    $post = get_post($id);
    if (!$post || $post->post_type!=='page' || $post->post_status!==$status || $post->post_password!==''
        || !current_user_can('edit_post',$id) || get_post_meta($id,'_elementor_edit_mode',true)!=='builder') return null;
    $link = get_permalink($post);
    if (!$link || !str_starts_with($link,site_origin().'/')) return null;
    $raw = get_post_meta($id,'_elementor_data',true);
    if (!is_string($raw) || strlen($raw)>3000000) return null;
    $nodes = json_decode($raw,false,128,JSON_THROW_ON_ERROR);
    if (!is_array($nodes)) return null;
    $seen = []; $editable = [];
    fields($nodes,$editable,$seen);
    $meta = [];
    foreach (COPY_KEYS as $key) {
        if (metadata_exists('post',$id,$key)) $meta[$key] = get_post_meta($id,$key,true);
    }
    $values = array_values(array_map(static fn($pair)=>$pair[0],$editable));
    $title = trim(wp_strip_all_tags($post->post_title));
    if ($title==='' || strlen($title)>600) return null;
    $source = hash('sha256',serialize([site_origin(),get_current_user_id(),ELEMENTOR_VERSION,$id,$post->post_status,
        $post->post_title,$post->post_content,$post->post_excerpt,$post->post_modified_gmt,$link,$raw,$meta,$values]));
    $public = ['version'=>ELEMENTOR_VERSION,'origin'=>site_origin(),'account'=>get_current_user_id(),'page'=>$id,
        'title'=>$title,'link'=>$link,'digest'=>$source,'widgets'=>$values,'elements'=>count($seen)];
    return compact('post','public','nodes','editable','meta');
}

function option_key(string $key): string {
    return 'webxni_draft_'.hash('sha256',site_origin().'|'.get_current_user_id().'|'.$key);
}

function recover_draft(int $page,array $original,string $key) {
    $ref = get_option(option_key($key));
    if (!is_array($ref) || ($ref['page'] ?? 0)!==$page || !isset($ref['draft'],$ref['proof'],$ref['source'])) return reject(409);
    $draft = snapshot((int)$ref['draft'],'draft');
    if (!$draft || (int)$draft['post']->post_author!==get_current_user_id()
        || !hash_equals($ref['source'],$original['public']['digest'])
        || !hash_equals($ref['proof'],$draft['public']['digest'])) return reject(409);
    $preview = get_preview_post_link($draft['post']);
    if (!is_string($preview) || !str_starts_with($preview,site_origin().'/')) return reject(409);
    return ['key'=>$key,'page'=>$page,'source'=>$ref['source'],'account'=>get_current_user_id(),'origin'=>site_origin(),
        'draft'=>(int)$ref['draft'],'status'=>'draft','proof'=>$ref['proof'],'preview'=>$preview,'edits'=>$ref['edits']];
}

function create_draft(int $page,array $original,string $key,$body) {
    if (!is_array($body) || !keys_match($body,['source','edits']) || !is_string($body['source'])
        || !hash_equals($original['public']['digest'],$body['source']) || !is_array($body['edits'])
        || !array_is_list($body['edits']) || !count($body['edits']) || count($body['edits'])>10) return reject(409);
    $edits = [];
    foreach ($body['edits'] as $item) {
        if (!is_array($item) || !is_string($item['id'] ?? null)) return reject(422);
        $id = $item['id'];
        if (isset($edits[$id]) || !isset($original['editable'][$id]) || !apply_edit($original['editable'][$id],$item))
            return reject(422);
        $edits[$id] = $item;
    }
    $encoded = wp_json_encode($original['nodes'],JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION,128);
    if (!$encoded || strlen($encoded)>3000000) return reject(422);
    // Use a non-autoloaded, site- and editor-bound reservation. A replay
    // reads an existing proof, or stops. It cannot create a second draft.
    $option = option_key($key);
    $body_hash = hash('sha256',serialize($body));
    if (!add_option($option,['request'=>$body_hash,'page'=>$page],'',false)) {
        $old = get_option($option);
        if (($old['request'] ?? '')!==$body_hash) return reject(409);
        return recover_draft($page,$original,$key);
    }
    $post = $original['post'];
    // Stop if another plugin tries to promote or redirect this insert.
    // An unrelated revision or autosave is outside this filter's scope.
    $guard = static function($data,$args,$raw,$updating) use ($key) {
        if (($raw['webxni_draft_key'] ?? '')===$key && ($updating || ($data['post_type'] ?? '')!=='page'
            || ($data['post_status'] ?? '')!=='draft' || (int)($data['post_author'] ?? 0)!==get_current_user_id())) {
            throw new \RuntimeException('Unsupported draft change');
        }
        return $data;
    };
    add_filter('wp_insert_post_data',$guard,PHP_INT_MAX,4);
    try {
        $draft = wp_insert_post(wp_slash([
            'post_type'=>'page','post_status'=>'draft','post_author'=>get_current_user_id(),
            'post_title'=>$post->post_title,'post_content'=>$post->post_content,'post_excerpt'=>$post->post_excerpt,
            'comment_status'=>'closed','ping_status'=>'closed','webxni_draft_key'=>$key
        ]),true);
    } finally {
        remove_filter('wp_insert_post_data',$guard,PHP_INT_MAX);
    }
    if (is_wp_error($draft) || !$draft || $draft===$page || get_post_status($draft)!=='draft') return reject(409);
    // The only post receiving Elementor data is the newly created draft.
    foreach ($original['meta'] as $name=>$value) update_post_meta($draft,$name,wp_slash($value));
    update_post_meta($draft,'_elementor_data',wp_slash($encoded));
    update_post_meta($draft,'_webxni_source_page',$page);
    update_post_meta($draft,'_webxni_request_option',$option);
    clean_post_cache($page);
    $latest = snapshot($page,'publish');
    $copy = snapshot($draft,'draft');
    if (!$latest || !$copy || $latest['public']['digest']!==$body['source']
        || $copy['meta']!==$original['meta'] || wp_json_encode($copy['nodes'],JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION,128)!==$encoded) return reject(409);
    foreach ($edits as $id=>$item) {
        if (!isset($copy['editable'][$id]) || !equal_values($copy['editable'][$id][0],$item)) return reject(409);
    }
    $receipt = ['request'=>$body_hash,'page'=>$page,'source'=>$body['source'],'draft'=>$draft,
        'proof'=>$copy['public']['digest'],'edits'=>array_values($edits)];
    if (!update_option($option,$receipt,false)) return reject(409);
    return recover_draft($page,$latest,$key);
}
