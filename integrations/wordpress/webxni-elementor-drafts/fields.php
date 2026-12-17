<?php
namespace WebXNI\Builder;
defined('ABSPATH') || exit;

function plain($v, int $max = 250): bool {
    return is_string($v) && strlen($v)<=$max && trim($v)!=='' && trim($v)===$v
        && !preg_match('/[<>\[\]{}\x00-\x1f\x7f]/u',$v)
        && !preg_match('/(?:^\s|\s$|&(?:lt|gt|lbrack|rbrack|lbrace|rbrace|#\d+|#x[\da-f]+);)/iu',$v)
        && !preg_match('/[<>\[\]{}]/u',html_entity_decode($v,ENT_QUOTES|ENT_HTML5,'UTF-8'));
}

function image_value(int $id): ?array {
    $post = get_post($id);
    if (!$id || !$post || $post->post_type!=='attachment' || $post->post_status!=='inherit' || $post->post_password!==''
        || !current_user_can('edit_post',$id)
        || !in_array($post->post_mime_type,['image/jpeg','image/png','image/webp','image/avif','image/gif'],true)) return null;
    if ($post->post_parent) {
        $parent = get_post($post->post_parent);
        if (!$parent || $parent->post_status!=='publish' || $parent->post_password!=='') return null;
    }
    $url = wp_get_attachment_url($id);
    $prefix = site_origin().'/wp-content/uploads/';
    if (!is_string($url) || !str_starts_with($url,$prefix) || strlen($url)>490
        || !preg_match('~^[a-zA-Z0-9._/-]+\.(?:jpeg|jpg|png|webp|avif|gif)$~iD',substr($url,strlen($prefix)))
        || str_contains($url,'..')) return null;
    $alt = get_post_meta($id,'_wp_attachment_image_alt',true);
    if ($alt!=='' && !plain($alt,360)) return null;
    return ['id'=>$id,'url'=>$url,'alt'=>$alt];
}

function valid_button_link($url): bool {
    if (!is_string($url) || strlen($url)>240) return false;
    if (preg_match('/^tel:\+?[0-9(). -]{7,26}$/iD',$url)) return true;
    if (str_starts_with($url,site_origin().'/')) $url=substr($url,strlen(site_origin()));
    return (bool)preg_match('~^/(?!wp-|admin\b|api\b|login\b|logout\b|cart\b|checkout\b|account\b)(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]*$~iD',$url);
}

function paragraph_value($raw): ?string {
    if (plain($raw,1800)) return $raw;
    if (is_string($raw) && preg_match('/^<p>([^<>]+)<\/p>$/Du',$raw,$m) && plain($m[1],1800)) return $m[1];
    return null;
}

// Read only supported literal fields. Ignore widgets with dynamic bindings,
// reusable sections and custom markup. Never return raw page JSON over REST.
function widget_field(object $node): ?array {
    $s = $node->settings ?? null;
    if (($node->elType ?? '')!=='widget' || !is_object($s) || !empty((array)($s->__dynamic__ ?? []))
        || !empty($node->templateID) || !empty($node->elements)) return null;
    $id = $node->id;
    switch ($node->widgetType ?? '') {
        case 'heading':
            $tag = $s->header_size ?? 'h2';
            if (!plain($s->title ?? '') || !in_array($tag,['h1','h2','h3','h4','h5','h6','div','span','p'],true)) return null;
            return ['id'=>$id,'kind'=>'heading','text'=>$s->title,'tag'=>$tag];
        case 'text-editor':
            $text = paragraph_value($s->editor ?? '');
            return $text===null ? null : ['id'=>$id,'kind'=>'paragraph','text'=>$text];
        case 'button':
            $url = $s->link->url ?? null;
            if (!plain($s->text ?? '',140) || !valid_button_link($url) || !empty($s->link->custom_attributes)) return null;
            return ['id'=>$id,'kind'=>'button','text'=>$s->text,'href'=>$url];
        case 'image':
            $media = $s->image ?? null;
            if (!is_object($media) || !is_numeric($media->id ?? null) || !empty($media->custom) || !empty($media->dynamic)
                || !in_array($media->source ?? 'library',['library',''],true)) return null;
            $img = image_value((int)$media->id);
            if (!$img || $img['url']!==($media->url ?? '')) return null;
            return ['id'=>$id,'kind'=>'image','image'=>$img];
    }
    return null;
}

function fields(array $nodes, array &$found, array &$seen, int $depth=0): void {
    if ($depth>35) throw new \RuntimeException('Unsupported depth');
    foreach ($nodes as $n) {
        if (!is_object($n) || !is_string($n->id ?? null) || !preg_match('/^[a-zA-Z0-9_-]{1,40}$/D',$n->id)
            || isset($seen[$n->id]) || count($seen)>=2000) throw new \RuntimeException('Ambiguous layout');
        $seen[$n->id] = true;
        if (in_array($n->elType ?? '',['section','column','container'],true)) {
            if (is_array($n->elements ?? null)) fields($n->elements,$found,$seen,$depth+1);
        } elseif (count($found)<120) {
            $field = widget_field($n);
            if ($field) $found[$n->id] = [$field,$n];
        }
    }
}

function equal_values(array $a,array $b): bool {
    ksort($a); ksort($b);
    if (array_keys($a)!==array_keys($b)) return false;
    foreach ($a as $key=>$value) {
        if (is_array($value) ? !is_array($b[$key]) || !equal_values($value,$b[$key]) : $value!==$b[$key]) return false;
    }
    return true;
}

function keys_match(array $a,array $keys): bool {
    return count($a)===count($keys) && !array_diff($keys,array_keys($a));
}

// Modify the in-memory copy only. Never accept a JSON tree or a setting name
// from the requester. Dynamic features and all other properties stay intact.
function apply_edit(array $pair,array $after): bool {
    [$before,$node] = $pair;
    if (!keys_match($after,array_keys($before)) || ($after['id'] ?? '')!==$before['id']
        || ($after['kind'] ?? '')!==$before['kind'] || equal_values($before,$after)) return false;
    $s = $node->settings;
    switch($before['kind']){
        case 'heading':
            if (!plain($after['text']) || !in_array($after['tag'],['h1','h2','h3','h4','h5','h6','div','span','p'],true)) return false;
            $s->title = $after['text'];
            if ($before['tag']!==$after['tag']) $s->header_size = $after['tag'];
            break;
        case 'paragraph':
            if (!plain($after['text'],1800)) return false;
            $s->editor = str_starts_with($s->editor,'<p>') ? '<p>'.$after['text'].'</p>' : $after['text'];
            break;
        case 'button':
            if (!plain($after['text'],140) || !valid_button_link($after['href'])) return false;
            if ($after['href']!==$before['href'] && (str_starts_with(strtolower($before['href']),'tel:') !== str_starts_with(strtolower($after['href']),'tel:')
                || (str_starts_with(strtolower($after['href']),'tel:') && !preg_match('/^tel:\+[1-9]\d{7,14}$/D',$after['href'])))) return false;
            $s->text = $after['text'];
            $s->link->url = $after['href'];
            break;
        case 'image':
            $img = $after['image'];
            if (!is_array($img) || !is_int($img['id'] ?? null) || $img['id']<1 || $img['id']>999999999 || $img['id']===$before['image']['id']) return false;
            $original = image_value($img['id']);
            if (!$original || !equal_values($original,$img) || $original['alt']==='') return false;
            foreach (['url','id','alt'] as $key) $s->image->$key=$img[$key];
            break;
        default: return false;
    }
    $actual = widget_field($node);
    return $actual && equal_values($actual,$after);
}

function library_page(int $page): array {
    $ids = get_posts(['post_type'=>'attachment','post_status'=>'inherit','post_mime_type'=>'image',
        'numberposts'=>13,'offset'=>12*($page-1),'orderby'=>'ID','order'=>'DESC','fields'=>'ids','has_password'=>false]);
    $items = [];
    foreach (array_slice($ids,0,12) as $id) {
        $image = image_value((int)$id);
        if (!$image) continue;
        $small = wp_get_attachment_image_url($id,'thumbnail');
        $items[] = ['image'=>$image,'thumbnail'=>is_string($small) && str_starts_with($small,site_origin().'/wp-content/uploads/')
            && !str_contains($small,'..') && preg_match('~^/wp-content/uploads/[a-zA-Z0-9._/-]+\.(?:jpeg|jpg|png|webp|avif|gif)$~iD',
            substr($small,strlen(site_origin()))) ? $small : $image['url']];
    }
    return ['origin'=>site_origin(),'account'=>get_current_user_id(),'page'=>$page,'items'=>$items,'more'=>count($ids)>12];
}
